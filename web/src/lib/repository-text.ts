/**
 * Reads every document in a repository, to find the links in them (spec section
 * 4.9). What was read is kept in memory while the repository is open, so the next
 * time only documents that changed are read.
 */
import { type FileEntry, MAX_TEXTS } from "../../../shared/api";
import { isDocumentPath } from "../../../shared/paths";
import type { Address } from "./addresses";
import * as api from "./api";
import type { NewText, Reading } from "./move-links";
import { versionOf } from "./text";

/** Keeps each answer small enough to arrive in a reasonable time on a phone. */
const MAX_BATCH_BYTES = 1_000_000;
/** The service has little processing time for each request. */
const MAX_STORE_BYTES = 400_000;
const AT_ONCE = 4;
const SYMBOLIC_LINK = "120000";

interface Known {
  text: string;
  editable: boolean;
  addresses: Address[];
}

/** Groups that are not too long, and not too large unless one item is. */
function batches<T>(items: T[], sizeOf: (item: T) => number, maxSize: number): T[][] {
  const all: T[][] = [];
  let size = 0;
  for (const item of items) {
    const last = all.at(-1);
    size += sizeOf(item);
    if (last && last.length < MAX_TEXTS && size <= maxSize) last.push(item);
    else {
      all.push([item]);
      size = sizeOf(item);
    }
  }
  return all;
}

/** Loads the part that reads markdown only when something moves. */
const loadAddresses = () =>
  import("./addresses").catch(() => {
    throw new api.Problem(
      "Cannot connect. Check your internet connection and try again.",
      "no_connection",
    );
  });

const bytesOf = (text: string) => new TextEncoder().encode(text);

/** Null if the repository is too large for GitHub to list in full. */
export type Read = (onprogress: (done: number, all: number) => void) => Promise<Reading | null>;

export class RepositoryText {
  /** By git's identifier, so what is kept is never out of date. */
  private known = new Map<string, Known>();

  constructor(private readonly repository: string) {}

  read: Read = async (onprogress) => {
    const { sha, tree, truncated } = await api.getFiles(this.repository);
    if (truncated) return null;
    const files = tree.filter(
      (f) => f.type === "blob" && f.mode !== SYMBOLIC_LINK && isDocumentPath(f.path),
    );
    const missing = [
      ...new Map(files.filter((f) => !this.known.has(f.sha)).map((f) => [f.sha, f])).values(),
    ];
    let done = 0;
    const waiting = batches(missing, (f) => f.size ?? 0, MAX_BATCH_BYTES);
    const work = async () => {
      for (let batch = waiting.shift(); batch; batch = waiting.shift()) {
        await this.learn(batch);
        done += batch.length;
        onprogress(done, missing.length);
      }
    };
    onprogress(0, missing.length);
    try {
      await Promise.all(Array.from({ length: AT_ONCE }, work));
    } catch (error) {
      // The others stop after what they are reading now.
      waiting.length = 0;
      throw error;
    }

    const documents = files.map(({ path, mode, sha: version }) => ({
      ...this.known.get(version)!,
      path,
      version,
      executable: mode === "100755",
    }));
    const now = new Set(files.map((f) => f.sha));
    for (const version of this.known.keys()) if (!now.has(version)) this.known.delete(version);
    return { seen: sha, paths: new Set(["", ...tree.map((f) => f.path)]), documents };
  };

  private async learn(files: FileEntry[]): Promise<void> {
    const versions = files.map((f) => f.sha);
    const [texts, { addressesIn }] = await Promise.all([
      api.readTexts(this.repository, versions),
      loadAddresses(),
    ]);
    for (const [i, version] of versions.entries()) {
      let text = texts[i] ?? null;
      let editable = true;
      // GitHub shortens long texts and converts some. Only the exact one can be changed.
      if (text === null || (await versionOf(bytesOf(text))) !== version) {
        const content = await api.getVersion(this.repository, version);
        text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(content);
        editable = (await versionOf(bytesOf(text))) === version;
      }
      this.known.set(version, { text, editable, addresses: addressesIn(text) });
    }
  }
}

/** Stores the new texts, so the move can name them. Returns what to send with it. */
export async function storeNewTexts(repository: string, changed: NewText[]) {
  for (const batch of batches(changed, (c) => bytesOf(c.text).length, MAX_STORE_BYTES)) {
    await api.storeTexts(repository, batch.map((c) => c.text));
  }
  return Promise.all(
    changed.map(async ({ path, text, executable }) => ({
      path,
      version: await versionOf(bytesOf(text)),
      executable,
    })),
  );
}
