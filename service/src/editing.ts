/**
 * Who is editing which document (spec section 4.4). It is a notice and not a
 * lock: nothing here stops anyone from editing or publishing.
 */
import { DurableObject } from "cloudflare:workers";
import type { EditingAnswer, EditorView, StartEditingAnswer } from "../../shared/api";
import { isDocumentPath } from "../../shared/paths";
import type { Person } from "./github-auth";
import { problem } from "./http";
import { log } from "./log";
import { problemWithRepository } from "./repositories";
import type { RepositoryContext, Route } from "./router";

/** How long a notice stays after the person last typed. */
export const NOTICE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

interface Notice {
  personId: number;
  name: string;
  path: string;
  since: number;
  typedAt: number;
}

const isCurrent = ({ typedAt }: Notice) => Date.now() < typedAt + NOTICE_LIFETIME_MS;
const view = ({ path, name, since }: Notice): EditorView => ({ path, name, since });

/** The notices of one repository. A person has at most one for each document. */
export class Editing extends DurableObject<Env> {
  /** Everyone's notices except this person's own. */
  async others(personId: number): Promise<EditorView[]> {
    return (await this.load()).filter((n) => n.personId !== personId).map(view);
  }

  /**
   * Records that the person is editing, or is still typing. Without `anyway`,
   * nothing is recorded if someone else is editing the document. Looking and
   * recording happen in one step, so of two people who start together one is told.
   */
  async start(person: Person, path: string, anyway: boolean): Promise<StartEditingAnswer> {
    const notices = await this.load();
    const here = notices.filter((n) => n.path === path);
    const others = here.filter((n) => n.personId !== person.id).map(view);
    const own = here.find((n) => n.personId === person.id);
    const answer = { others, alreadyEditing: own !== undefined };
    if (others.length && !anyway) return answer;
    const now = Date.now();
    const notice: Notice = {
      personId: person.id,
      name: person.name,
      path,
      since: own?.since ?? now,
      typedAt: now,
    };
    await this.save([...notices.filter((n) => n !== own), notice]);
    return answer;
  }

  async stop(personId: number, path: string): Promise<void> {
    const notices = await this.load();
    const left = notices.filter((n) => n.personId !== personId || n.path !== path);
    if (left.length !== notices.length) await this.save(left);
  }

  /** Removes the names and paths of notices that have ended. */
  override async alarm(): Promise<void> {
    await this.save(await this.load());
  }

  private async load(): Promise<Notice[]> {
    return ((await this.ctx.storage.get<Notice[]>("notices")) ?? []).filter(isCurrent);
  }

  private async save(notices: Notice[]): Promise<void> {
    if (notices.length === 0) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return;
    }
    await this.ctx.storage.put("notices", notices);
    const firstEnd = Math.min(...notices.map((n) => n.typedAt)) + NOTICE_LIFETIME_MS;
    await this.ctx.storage.setAlarm(firstEnd);
  }
}

/** By GitHub's number and not by name: a deleted repository's name can be used again. */
const noticesFor = ({ env, repository }: RepositoryContext) =>
  env.EDITING.getByName(String(repository.id));

/**
 * The person's list can be older than a change on GitHub, so the routes that
 * answer with names ask GitHub first whether they can still open the repository.
 */
async function listEditing(context: RepositoryContext): Promise<Response> {
  const lost = await problemWithRepository(context);
  if (lost) return lost;
  const editors = await noticesFor(context).others(context.person.id);
  return Response.json({ editors } satisfies EditingAnswer);
}

async function startEditing(context: RepositoryContext): Promise<Response> {
  const { person, url } = context;
  const path = url.searchParams.get("path") ?? "";
  if (!isDocumentPath(path)) return problem("path_not_allowed");
  const lost = await problemWithRepository(context);
  if (lost) return lost;
  const anyway = url.searchParams.get("anyway") === "1";
  const answer: StartEditingAnswer = await noticesFor(context).start(person, path, anyway);
  return Response.json(answer);
}

async function stopEditing(context: RepositoryContext): Promise<Response> {
  const path = context.url.searchParams.get("path") ?? "";
  if (!isDocumentPath(path)) return problem("path_not_allowed");
  await noticesFor(context).stop(context.person.id, path);
  return new Response(null, { status: 204 });
}

/** After a publish. The document is saved by then, so a problem here is only logged. */
export async function endNotice(context: RepositoryContext, path: string): Promise<void> {
  try {
    await noticesFor(context).stop(context.person.id, path);
  } catch {
    log("editing_notice_left");
  }
}

export const editingRoutes: Route[] = [
  { method: "GET", path: "/api/editing", access: "repository", needs: "read", handle: listEditing },
  {
    method: "POST",
    path: "/api/editing",
    access: "repository",
    needs: "write",
    handle: startEditing,
  },
  {
    // Someone who lost write access can still take their own notice away.
    method: "DELETE",
    path: "/api/editing",
    access: "repository",
    needs: "read",
    handle: stopEditing,
  },
];
