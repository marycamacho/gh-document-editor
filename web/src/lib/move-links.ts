/**
 * Keeps links and images working when something moves (spec section 4.9). Works out
 * the new text of each document, and changes nothing by itself.
 */
import { folderOf } from "../../../shared/paths";
import type { Address } from "./addresses";
import { decoded, pathFrom } from "./links";
import { pathAfter } from "./organize";

export interface RepositoryDocument {
  path: string;
  /** Git's identifier for its content. */
  version: string;
  executable: boolean;
  text: string;
  /** False when it is not saved as UTF-8. Changing it would damage it. */
  editable: boolean;
  addresses: Address[];
}

/** Every document as it was at one moment, and every path there was. */
export interface Reading {
  /** Says which state of the repository this is. */
  seen: string;
  /** Files and folders, also those the app does not show. "" is the top level. */
  paths: ReadonlySet<string>;
  documents: RepositoryDocument[];
}

export interface Move {
  from: string;
  to: string;
}

/** A link that was left as it is, in a document by its path after the move. */
export interface LinkLeft {
  document: string;
  address: string;
}

export interface NewText {
  /** After the move. */
  path: string;
  text: string;
  executable: boolean;
}

/** What happens to links when something moves. */
export interface LinkPlan {
  changed: NewText[];
  left: LinkLeft[];
}

/** In markdown, in a table and in HTML, these could end the address or mean something else. */
const SPECIAL = /[\s%?#()<>\\&|"'`:\p{Cc}]/gu;
const encoded = (path: string) =>
  path.replace(SPECIAL, (c) =>
    [...new TextEncoder().encode(c)]
      .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`)
      .join(""),
  );

/** The way from a document to a file or folder. */
function relative(document: string, target: string): string {
  const here = folderOf(document).split("/").filter(Boolean);
  const there = target.split("/").filter(Boolean);
  let same = 0;
  while (same < here.length && here[same] === there[same]) same++;
  return [...here.slice(same).map(() => ".."), ...there.slice(same)].join("/") || ".";
}

/** The same kind of address as `old`, for where the file is now. */
function addressTo(target: string, document: string, old: string): string {
  const end = old.endsWith("/") ? "/" : "";
  if (old.startsWith("/")) return `/${encoded(target)}${target && end}`;
  const way = encoded(relative(document, target));
  return (old.startsWith("./") && !way.startsWith(".") ? "./" : "") + way + end;
}

const COMMIT = /^[\da-f]{40}$/;

/**
 * The paths that a web address to this repository on GitHub can mean. There can be
 * several, because the name of a branch can have slashes in it too.
 */
function pathsOnGitHub(address: string, repository: string): string[] {
  let url: URL;
  try {
    url = new URL(address, "https://github.com");
  } catch {
    return [];
  }
  const [, owner, name, ...rest] = decoded(url.pathname).split("/");
  if (`${owner}/${name}`.toLowerCase() !== repository.toLowerCase()) return [];
  if (/^(www\.)?github\.com$/.test(url.hostname)) {
    if (!["blob", "tree", "raw", "edit", "blame"].includes(rest.shift() ?? "")) return [];
  } else if (url.hostname !== "raw.githubusercontent.com") return [];
  // An address to one old version keeps working.
  if (COMMIT.test(rest[0] ?? "")) return [];
  return rest.map((_, i) => rest.slice(i + 1).join("/").replace(/\/$/, "")).filter(Boolean);
}

const withoutEnding = (path: string) => path.replace(/\.[^./]+$/, "");

/** Every link that has to change, and those that cannot be changed here. */
export function planMove(
  { paths, documents }: Reading,
  { from, to }: Move,
  repository: string,
): LinkPlan {
  const after = (path: string) => pathAfter(path, from, to);
  const moves = (path: string) => paths.has(path) && after(path) !== path;
  // Some websites made from documents leave the ending out of their links.
  const movedWithoutEnding = new Set(
    documents.filter((d) => moves(d.path)).map((d) => withoutEnding(d.path)),
  );
  const changed: NewText[] = [];
  const left: LinkLeft[] = [];

  for (const { path, text, editable, executable, addresses } of documents) {
    const newPath = after(path);
    /** What to put in place of an address. Null: nothing. */
    const newAddress = (address: Address): string | "left" | null => {
      const { kind, means, several } = address;
      if (kind === "web") return pathsOnGitHub(means, repository).some(moves) ? "left" : null;
      if (several) {
        const parts = means.split(/[\s,]+/).map((part) => pathFrom(path, decoded(part)));
        const affected = folderOf(path) !== folderOf(newPath) || parts.some((p) => p && moves(p));
        return affected ? "left" : null;
      }
      const target = pathFrom(path, means);
      if (target === null || !paths.has(target)) {
        // Not a file here. It matters only if the move changes what it means.
        if (target !== null && movedWithoutEnding.has(target)) return "left";
        if (newPath === path) return null;
        const same =
          target === null
            ? folderOf(path) === folderOf(newPath)
            : pathFrom(newPath, means) === after(target);
        return same ? null : "left";
      }
      if (pathFrom(newPath, means) === after(target)) return null;
      return editable ? addressTo(after(target), newPath, means) : "left";
    };

    let result = "";
    let done = 0;
    for (const address of addresses) {
      const next = newAddress(address);
      if (next === "left") left.push({ document: newPath, address: address.written });
      else if (next !== null) {
        result += text.slice(done, address.from) + next;
        done = address.to;
      }
    }
    if (done) changed.push({ path: newPath, text: result + text.slice(done), executable });
  }
  return { changed, left };
}

/** The other documents that link to this one. */
export function documentsLinkingTo(
  { paths, documents }: Reading,
  target: string,
  repository: string,
): string[] {
  const linksToIt = (path: string, { kind, means, several }: Address) => {
    if (kind === "web") return pathsOnGitHub(means, repository).includes(target);
    if (several) return false;
    const found = pathFrom(path, means);
    if (found === null || paths.has(found)) return found === target;
    return found === withoutEnding(target);
  };
  return documents
    .filter((d) => d.path !== target && d.addresses.some((a) => linksToIt(d.path, a)))
    .map((d) => d.path);
}
