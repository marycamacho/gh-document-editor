/**
 * Unpublished text, kept in this browser (spec section 4.3). The service never
 * sees it. Each person's text is kept under their own GitHub name, so someone
 * else who signs in on the same device is not shown it.
 */
import type { DocumentText } from "./text";

export interface Draft extends DocumentText {
  /** "owner/name" */
  repository: string;
  path: string;
  /** The version the edit started from, or null for a document that was never published. */
  base: string | null;
  savedAt: number;
  /** The open editor that wrote it, so two tabs never delete each other's text. */
  editor: string;
}

const PREFIX = "wordwell-draft:";
const keyOf = (person: string, { repository, path }: Pick<Draft, "repository" | "path">) =>
  `${PREFIX}${person.toLowerCase()}:${repository.toLowerCase()}:${path}`;

/** The browser would not keep the text. */
export class NotSaved extends Error {}

export class Drafts {
  constructor(
    private readonly person: string,
    private readonly storage: Storage = localStorage,
  ) {}

  save(draft: Draft): void {
    try {
      this.storage.setItem(keyOf(this.person, draft), JSON.stringify(draft));
    } catch {
      throw new NotSaved();
    }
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

  private read(key: string): Draft | null {
    try {
      return JSON.parse(this.storage.getItem(key) ?? "null") as Draft | null;
    } catch {
      return null;
    }
  }
}
