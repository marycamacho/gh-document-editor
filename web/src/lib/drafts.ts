/**
 * Unpublished text, kept in this browser (spec section 4.3). The service never
 * sees it. Each person's text is kept under their own GitHub name, so someone
 * else who signs in on the same device is not shown it.
 */
import { type DocumentText, encodeText } from "./text";

export interface Draft extends DocumentText {
  /** "owner/name" */
  repository: string;
  path: string;
  /** The version the edit started from, or null for a document that was never published. */
  base: string | null;
  savedAt: number;
  /** The open editor that wrote it, so two tabs never delete each other's text. */
  editor: string;
  /**
   * Versions sent to be published since the last one known to have worked, oldest
   * first. The answer may not have arrived, so one of them may be published.
   */
  sent?: string[];
}

/** A publish that worked. */
export interface Published {
  repository: string;
  path: string;
  version: string;
  content: DocumentText;
  /** The editor that published it. The person may have left it since. */
  editor: string;
}

/** What was sent before this version no longer matters. Seen again, it is someone else's change. */
export const sentSince = (sent: string[], version: string) =>
  sent.includes(version) ? sent.slice(sent.indexOf(version)) : [];

type Listener = (published?: Published) => void;

const PREFIX = "wordwell-draft:";
const keyOf = (person: string, { repository, path }: Pick<Draft, "repository" | "path">) =>
  `${PREFIX}${person.toLowerCase()}:${repository.toLowerCase()}:${path}`;

/** The browser would not keep the text. */
export class NotSaved extends Error {}

export class Drafts {
  private readonly listeners = new Set<Listener>();
  /** What is being published now. The answer says whether it is still unsaved. */
  private readonly sending = new Set<string>();

  constructor(
    private readonly person: string,
    private readonly storage: Storage = localStorage,
  ) {}

  /** Calls `listener` after each change made in this tab. Returns how to stop. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  save(draft: Draft): void {
    try {
      this.storage.setItem(keyOf(this.person, draft), JSON.stringify(draft));
    } catch {
      throw new NotSaved();
    }
    this.changed();
  }

  /**
   * Removes the text that was published. Text written since then stays. If it
   * continues from what was published, that is now the version it started from.
   */
  published(done: Published): void {
    const draft = this.get(done.repository, done.path);
    const sent = sentSince(draft?.sent ?? [], done.version);
    const continues = sent.length > 0;
    const older = draft?.editor === done.editor && !continues;
    if (draft && (older || encodeText(draft) === encodeText(done.content))) {
      this.remove(done.repository, done.path);
    } else if (draft && continues) {
      try {
        this.save({ ...draft, base: done.version, sent });
      } catch {
        // The earlier copy is still there.
      }
    }
    this.changed(done);
  }

  /** Names one document's text on this device, the same in every tab. */
  nameOf(repository: string, path: string): string {
    return keyOf(this.person, { repository, path });
  }

  get(repository: string, path: string): Draft | null {
    return this.read(keyOf(this.person, { repository, path }));
  }

  /** `editor`: only if that editor wrote it last. */
  remove(repository: string, path: string, editor?: string): void {
    const key = keyOf(this.person, { repository, path });
    if (editor && this.read(key)?.editor !== editor) return;
    try {
      this.storage.removeItem(key);
    } catch {
      // A browser that refuses storage has nothing to remove.
    }
    this.changed();
  }

  /** Says that a publish of this document starts, or has ended. */
  setSending(repository: string, path: string, sending: boolean): void {
    const key = keyOf(this.person, { repository, path });
    if (sending) this.sending.add(key);
    else this.sending.delete(key);
    this.changed();
  }

  /** Drafts that nothing is happening to, so the person has to act. */
  waiting(): Draft[] {
    return this.all().filter((draft) => !this.sending.has(keyOf(this.person, draft)));
  }

  /** This person's drafts, by repository and path. */
  all(): Draft[] {
    const start = keyOf(this.person, { repository: "", path: "" }).slice(0, -1);
    let keys: string[];
    try {
      keys = Array.from({ length: this.storage.length }, (_, i) => this.storage.key(i) ?? "");
    } catch {
      return [];
    }
    return keys
      .filter((key) => key.startsWith(start))
      .map((key) => this.read(key))
      .filter((draft) => draft !== null)
      .sort((a, b) =>
        `${a.repository}/${a.path}`.localeCompare(`${b.repository}/${b.path}`, undefined),
      );
  }

  private changed(published?: Published): void {
    for (const listener of [...this.listeners]) listener(published);
  }

  private read(key: string): Draft | null {
    try {
      return JSON.parse(this.storage.getItem(key) ?? "null") as Draft | null;
    } catch {
      return null;
    }
  }
}
