/**
 * Renaming, moving and deleting documents, and creating, renaming and deleting
 * folders (spec sections 4.7, 4.8 and 5.4). Each is published as one change. It is
 * worked out from the repository as it is at that moment, so what other people
 * published since the person confirmed moves along or stops the action.
 */
import type { ChangedDocument, LinkChanges, PublishAnswer } from "../../shared/api";
import {
  FOLDER_MARKER,
  folderOf,
  isDocumentPath,
  isPlainPath,
  nameOf,
  VERSION,
} from "../../shared/paths";
import { problem, readJson } from "./http";
import {
  type Change,
  type Entry,
  type FileChange,
  fileMode,
  findFile,
  publishChange,
  sameName,
  type Snapshot,
} from "./publish";
import type { RepositoryContext, Route } from "./router";

const done = () => new Response(null, { status: 204 });
const parameter = ({ url }: RepositoryContext, name: string) => url.searchParams.get(name) ?? "";

/**
 * Whether the name is in use. Changing only the capital letters of `except`, in
 * the same folder, is allowed.
 */
const isTaken = (entries: Entry[], name: string, except?: string) =>
  entries.some((e) => e.name !== except && sameName(e.name, name));

/**
 * The links that change with a move, which the browser worked out. Null if the
 * request is not right: every document has to be one the person could save to.
 */
async function linkChanges({ request }: RepositoryContext): Promise<LinkChanges | null> {
  const sent = await readJson<LinkChanges>(request);
  const seen: unknown = sent?.seen;
  const documents: unknown = sent?.documents;
  if (seen !== null && !(typeof seen === "string" && VERSION.test(seen))) return null;
  if (!Array.isArray(documents)) return null;
  const isRight = (document: unknown): document is ChangedDocument => {
    const { path, version, executable } = (document ?? {}) as Record<string, unknown>;
    return (
      typeof path === "string" &&
      isDocumentPath(path) &&
      typeof version === "string" &&
      VERSION.test(version) &&
      typeof executable === "boolean"
    );
  };
  // Without `seen`, they could replace text that nobody has read.
  if (!documents.every(isRight) || (seen === null && documents.length > 0)) return null;
  return { seen, documents };
}

/** Whether someone published something after the links were worked out. */
const isOutdated = ({ seen }: LinkChanges, { head, tree }: Snapshot) =>
  // GitHub names the list of files by its commit, or by the list itself.
  seen !== null && seen !== head && seen !== tree;

const withNewLinks = (documents: ChangedDocument[]): FileChange[] =>
  documents.map(({ path, version, executable }) => ({
    path,
    mode: executable ? "100755" : "100644",
    type: "blob",
    sha: version,
  }));

/** Both renames and moves. `base` is the version the links were worked out from, or the one the person saw. */
async function moveDocument(context: RepositoryContext): Promise<Response> {
  const path = parameter(context, "path");
  const to = parameter(context, "to");
  const base = parameter(context, "base");
  if (!isDocumentPath(path) || !isDocumentPath(to) || path === to || !VERSION.test(base)) {
    return problem("path_not_allowed");
  }
  const links = await linkChanges(context);
  if (!links || links.documents.some((d) => d.path === path)) return problem("path_not_allowed");
  const own = links.documents.find((d) => d.path === to);
  const sameFolder = folderOf(path) === folderOf(to);
  let version = own?.version ?? base;
  const failed = await publishChange(context, {
    message: `Docs: ${sameFolder ? "rename" : "move"} ${path} to ${to}`,
    look: { folder: folderOf(path), other: folderOf(to) },
    plan: (snapshot) => {
      const { entries, otherEntries } = snapshot;
      const file = findFile(entries, nameOf(path));
      // An earlier try worked, but its answer never arrived.
      if (!file && findFile(otherEntries, nameOf(to))?.oid === version) return "done";
      if (isOutdated(links, snapshot)) return "repository_changed";
      if (!file) return "document_not_found";
      if (!otherEntries) return "folder_not_found";
      if (isTaken(otherEntries, nameOf(to), sameFolder ? nameOf(path) : undefined)) {
        return "name_taken";
      }
      // The content as it is now, which can be newer than what the person saw.
      if (!own) version = file.oid;
      const mode = fileMode(file);
      return {
        files: [
          { path, mode, type: "blob", sha: null },
          { path: to, mode, type: "blob", sha: version },
          ...withNewLinks(links.documents.filter((d) => d !== own)),
        ],
      };
    },
    first: "document_not_found",
  });
  return failed ?? Response.json({ version } satisfies PublishAnswer);
}

/** Only the version the person saw, so nobody's newer text is deleted unread. */
async function deleteDocument(context: RepositoryContext): Promise<Response> {
  const path = parameter(context, "path");
  const base = parameter(context, "base");
  if (!isDocumentPath(path) || !VERSION.test(base)) return problem("path_not_allowed");
  const failed = await publishChange(context, {
    message: `Docs: delete ${path}`,
    look: { folder: folderOf(path) },
    plan: ({ entries }) => {
      const file = findFile(entries, nameOf(path));
      if (!file) return "document_not_found";
      if (file.oid !== base) return "document_changed_not_deleted";
      return { files: [{ path, mode: fileMode(file), type: "blob", sha: null }] };
    },
    first: "document_not_found",
  });
  return failed ?? done();
}

async function createFolder(context: RepositoryContext): Promise<Response> {
  const path = parameter(context, "path");
  if (!isPlainPath(path)) return problem("path_not_allowed");
  const marker = `${path}/${FOLDER_MARKER}`;
  const change: Change = {
    message: `Docs: create folder ${path}`,
    look: { folder: folderOf(path) },
    plan: ({ entries }) => {
      if (!entries) return "folder_not_found";
      if (isTaken(entries, nameOf(path))) return "folder_name_taken";
      return { files: [{ path: marker, mode: "100644", type: "blob", content: "" }] };
    },
    first: { path: marker, text: "" },
  };
  return (await publishChange(context, change)) ?? done();
}

/** Everything in it comes along, also files the app does not show. */
async function renameFolder(context: RepositoryContext): Promise<Response> {
  const path = parameter(context, "path");
  const to = parameter(context, "to");
  const folder = folderOf(path);
  if (!isPlainPath(path) || !isPlainPath(to) || path === to || folderOf(to) !== folder) {
    return problem("path_not_allowed");
  }
  const links = await linkChanges(context);
  if (!links || links.documents.some((d) => d.path.startsWith(`${path}/`))) {
    return problem("path_not_allowed");
  }
  const failed = await publishChange(context, {
    message: `Docs: rename folder ${path} to ${to}`,
    look: { folder },
    plan: (snapshot) => {
      const { entries } = snapshot;
      const found = entries?.find((e) => e.name === nameOf(path) && e.type === "tree");
      if (!entries || !found) return "folder_not_found";
      if (isOutdated(links, snapshot)) return "repository_changed";
      if (isTaken(entries, nameOf(to), nameOf(path))) return "folder_name_taken";
      return {
        folder,
        entries: entries.map((e) => (e === found ? { ...e, name: nameOf(to) } : e)),
        files: withNewLinks(links.documents),
      };
    },
    first: "folder_not_found",
  });
  return failed ?? done();
}

async function deleteFolder(context: RepositoryContext): Promise<Response> {
  const path = parameter(context, "path");
  if (!isPlainPath(path)) return problem("path_not_allowed");
  const failed = await publishChange(context, {
    message: `Docs: delete folder ${path}`,
    look: { folder: path },
    plan: ({ entries }) => {
      if (!entries) return "folder_not_found";
      const marker = findFile(entries, FOLDER_MARKER);
      if (!marker || entries.length > 1) return "folder_not_empty";
      const file = `${path}/${FOLDER_MARKER}`;
      return { files: [{ path: file, mode: fileMode(marker), type: "blob", sha: null }] };
    },
    first: "folder_not_found",
  });
  return failed ?? done();
}

// As with saving, publishChange() checks write access with GitHub, so that a
// refusal can say why.
const shared = { access: "repository", needs: "read" } as const;
export const organizeRoutes: Route[] = [
  { method: "POST", path: "/api/document/move", ...shared, handle: moveDocument },
  { method: "DELETE", path: "/api/document", ...shared, handle: deleteDocument },
  { method: "POST", path: "/api/folder", ...shared, handle: createFolder },
  { method: "POST", path: "/api/folder/rename", ...shared, handle: renameFolder },
  { method: "DELETE", path: "/api/folder", ...shared, handle: deleteFolder },
];
