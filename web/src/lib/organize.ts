/** Renaming, moving and deleting documents and folders (spec sections 4.7 and 4.8). */
import type { ProblemCode, TreeAnswer } from "../../../shared/api";
import { isPlainPath } from "../../../shared/paths";
import { folderPaths, isDuplicatePath, joinPath } from "../../../src/lib/tree";
import { NOT_IN_NAMES } from "./new-document";

export type Action =
  | "rename-document"
  | "move-document"
  | "delete-document"
  | "create-folder"
  | "rename-folder"
  | "delete-folder";

/** What an action did. `from` is null for something new, and `to` for something deleted. */
export interface Organized {
  from: string | null;
  to: string | null;
  isFolder: boolean;
}

/**
 * What the service says when the action is tried again after it worked, but its
 * answer never arrived. There can be another reason, so isDone() has to agree.
 */
export const ALREADY_DONE: Record<Action, ProblemCode> = {
  "rename-document": "document_not_found",
  "move-document": "document_not_found",
  "delete-document": "document_not_found",
  "create-folder": "folder_name_taken",
  "rename-folder": "folder_not_found",
  "delete-folder": "folder_not_found",
};

export const isInside = (path: string, folder: string) => path.startsWith(`${folder}/`);

/** Where `path` is after something was renamed or moved. It can be that, or be inside it. */
export const pathAfter = (path: string, from: string, to: string) =>
  path === from || isInside(path, from) ? to + path.slice(from.length) : path;

/** The tree as it is now. GitHub can take a moment to give the new one. */
export function treeAfter(tree: TreeAnswer, { from, to, isFolder }: Organized): TreeAnswer {
  if (from === null) return to === null ? tree : { ...tree, folders: [...tree.folders, to] };
  const after = (paths: string[]) =>
    to === null ? paths.filter((p) => p !== from) : paths.map((p) => pathAfter(p, from, to));
  if (!isFolder) return { ...tree, documents: after(tree.documents) };
  const counts = Object.entries(tree.otherFiles);
  return {
    ...tree,
    documents: after(tree.documents),
    folders: after(tree.folders),
    otherFiles:
      to === null
        ? tree.otherFiles
        : Object.fromEntries(counts.map(([folder, n]) => [pathAfter(folder, from, to), n])),
  };
}

/** Whether the repository is as it should be after the action. */
export function isDone(tree: TreeAnswer, { from, to, isFolder }: Organized): boolean {
  const has = (path: string) =>
    isFolder ? contentsOf(tree, path) !== null : tree.documents.includes(path);
  return (from === null || !has(from)) && (to === null || has(to));
}

export interface FolderContents {
  documents: number;
  folders: number;
  /** Files the app does not show. */
  others: number;
}

/** What is in a folder, at any depth. Null if the tree does not have it. */
export function contentsOf(tree: TreeAnswer, folder: string): FolderContents | null {
  const inside = tree.documents.filter((d) => isInside(d, folder));
  const marked = tree.folders.map((f) => `${f}/x`);
  const folders = folderPaths([...inside, ...marked]);
  if (!folders.includes(folder)) return null;
  const others = Object.entries(tree.otherFiles)
    .filter(([path]) => path === folder || isInside(path, folder))
    .reduce((sum, [, count]) => sum + count, 0);
  return {
    documents: inside.length,
    folders: folders.filter((f) => isInside(f, folder)).length,
    others,
  };
}

/** What is wrong with a folder's name, or null if it can be used. `taken`: paths already in use. */
export function folderNameProblem(name: string, parent: string, taken: string[]): string | null {
  if (!name) return "Give the folder a name.";
  if (NOT_IN_NAMES.test(name)) {
    return 'The folder name cannot contain any of these: \\ / : * ? " < > |';
  }
  if (!isPlainPath(name)) return "The folder name cannot start with a dot.";
  if (isDuplicatePath(joinPath(parent, name), taken)) {
    return "Something with this name is already in this folder. Choose another name.";
  }
  return null;
}
