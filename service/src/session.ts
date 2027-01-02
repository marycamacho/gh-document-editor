import { DurableObject } from "cloudflare:workers";
import { seal, unseal, type Sealed } from "./crypto";
import { renewTokens, type Person, type Tokens } from "./github-auth";
import type { RepositoryList } from "./repositories";
import { log } from "./log";

export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
/** Renew a little early so a token cannot expire partway through a request. */
export const RENEW_BEFORE_MS = 5 * 60 * 1000;
/** Record "last used" at most this often, to avoid a write on every request. */
const TOUCH_EVERY_MS = 60 * 1000;

type StoredTokens = Pick<Tokens, "accessToken" | "refreshToken">;

interface SessionRecord {
  person: Person;
  tokens: Sealed;
  accessExpiresAt: number;
  lastUsedAt: number;
}

export type OpenedSession =
  | { status: "active"; person: Person; accessToken: string }
  | { status: "signed-out" }
  | { status: "unavailable" };

/**
 * One signed-in browser. A Durable Object runs in a single place, which is
 * what lets it guarantee that only one renewal is ever in progress: GitHub
 * accepts each renewal code once, so two at a time would sign the person out.
 */
export class Session extends DurableObject<Env> {
  private renewal: Promise<OpenedSession> | null = null;

  async start(person: Person, tokens: Tokens): Promise<void> {
    const now = Date.now();
    await this.save({
      person,
      tokens: await this.sealTokens(tokens),
      accessExpiresAt: tokens.accessExpiresAt,
      lastUsedAt: now,
    });
    await this.ctx.storage.setAlarm(now + SESSION_LIFETIME_MS);
  }

  /** The person and a working GitHub token, renewed first if it needs it. */
  async open(): Promise<OpenedSession> {
    const record = await this.load();
    if (!record) return { status: "signed-out" };

    const now = Date.now();
    if (now >= record.lastUsedAt + SESSION_LIFETIME_MS) {
      await this.end();
      return { status: "signed-out" };
    }
    if (now - record.lastUsedAt >= TOUCH_EVERY_MS) {
      record.lastUsedAt = now;
      await this.save(record);
    }
    if (now < record.accessExpiresAt - RENEW_BEFORE_MS) {
      const tokens = await this.openTokens(record);
      if (!tokens) return { status: "signed-out" };
      return { status: "active", person: record.person, accessToken: tokens.accessToken };
    }

    this.renewal ??= this.renew().finally(() => {
      this.renewal = null;
    });
    return this.renewal;
  }

  /** The repository list kept with this session, or null if it has not been fetched yet. */
  async repositoryList(): Promise<RepositoryList | null> {
    if (!(await this.load())) return null;
    return (await this.ctx.storage.get<RepositoryList>("repositories")) ?? null;
  }

  /**
   * Saves `list`. With `replaces`, only if the stored list is still that
   * version, so results from an older list never overwrite a newer one. Does
   * nothing once the session has ended, so a slow answer cannot leave data behind.
   */
  async saveRepositoryList(list: RepositoryList, replaces: string | null): Promise<void> {
    if (!(await this.load())) return;
    if (replaces !== null) {
      const stored = await this.ctx.storage.get<RepositoryList>("repositories");
      if (stored?.version !== replaces) return;
    }
    await this.ctx.storage.put("repositories", list);
  }

  async end(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  /** Removes the stored tokens once the session has gone unused for 30 days. */
  override async alarm(): Promise<void> {
    const record = await this.load();
    if (!record) return;
    const endsAt = record.lastUsedAt + SESSION_LIFETIME_MS;
    if (Date.now() >= endsAt) await this.end();
    else await this.ctx.storage.setAlarm(endsAt);
  }

  private async renew(): Promise<OpenedSession> {
    // Read again: another renewal may have finished since open() looked.
    const before = await this.load();
    if (!before) return { status: "signed-out" };
    const current = await this.openTokens(before);
    if (!current) return { status: "signed-out" };
    const active = (accessToken: string): OpenedSession => ({
      status: "active",
      person: before.person,
      accessToken,
    });
    if (Date.now() < before.accessExpiresAt - RENEW_BEFORE_MS) return active(current.accessToken);

    const renewed = await renewTokens(
      { clientId: this.env.GITHUB_CLIENT_ID, clientSecret: this.env.GITHUB_CLIENT_SECRET },
      current.refreshToken,
    );

    if (!renewed.ok) {
      if (renewed.reason === "refused") {
        await this.end();
        return { status: "signed-out" };
      }
      // GitHub is having trouble. The current token may have minutes left.
      return Date.now() < before.accessExpiresAt
        ? active(current.accessToken)
        : { status: "unavailable" };
    }

    const tokens = await this.sealTokens(renewed.value);
    // Read again last of all: the person may have signed out while GitHub was
    // answering, and saving would bring the session back.
    const latest = await this.load();
    if (!latest) return { status: "signed-out" };
    const { accessToken, accessExpiresAt } = renewed.value;
    await this.save({ ...latest, tokens, accessExpiresAt });
    return active(accessToken);
  }

  private load(): Promise<SessionRecord | undefined> {
    return this.ctx.storage.get<SessionRecord>("session");
  }

  private save(record: SessionRecord): Promise<void> {
    return this.ctx.storage.put("session", record);
  }

  private sealTokens({ accessToken, refreshToken }: Tokens): Promise<Sealed> {
    return seal(
      this.env.SESSION_KEY,
      this.ctx.id.toString(),
      JSON.stringify({ accessToken, refreshToken } satisfies StoredTokens),
    );
  }

  /**
   * Null when SESSION_KEY is not the one the tokens were saved with. The record
   * is left alone, so correcting a mistyped key brings the session back.
   */
  private async openTokens(record: SessionRecord): Promise<StoredTokens | null> {
    try {
      const text = await unseal(this.env.SESSION_KEY, this.ctx.id.toString(), record.tokens);
      return JSON.parse(text) as StoredTokens;
    } catch {
      log("session_unreadable");
      return null;
    }
  }
}
