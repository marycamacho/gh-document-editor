import type { TreeNode } from "./types";

// Made once: comparing thousands of names with localeCompare is slow.
const byName = new Intl.Collator(undefined, { sensitivity: "base" });

/**
 * Build a nested folder tree from flat .md file paths (relative to the docs root).
 * `folders` adds folders that may have no documents in them.
 * Folders sort before files; both alphabetically, case-insensitive.
 */
export function buildTree(paths: string[], folders: string[] = []): TreeNode[] {
  const root: TreeNode = { name: "", path: "", type: "dir", children: [] };
  const byPath = new Map<string, TreeNode>([["", root]]);

  const add = (path: string, type: TreeNode["type"]): TreeNode => {
    const found = byPath.get(path);
    if (found) return found;
    const slash = path.lastIndexOf("/");
    const node: TreeNode = { name: path.slice(slash + 1), path, type, children: [] };
    byPath.set(path, node);
    add(path.slice(0, Math.max(slash, 0)), "dir").children.push(node);
    return node;
  };
  for (const path of folders) add(path, "dir");
  for (const path of paths) add(path, "file");

  for (const { children } of byPath.values()) {
    children.sort((a, b) =>
      a.type === b.type ? byName.compare(a.name, b.name) : a.type === "dir" ? -1 : 1,
    );
  }
  return root.children;
}

/** All folder paths in the tree, root ("") included, for the new-document dropdown. */
export function folderPaths(paths: string[]): string[] {
  const folders = new Set<string>([""]);
  for (const path of paths) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      folders.add(parts.slice(0, i).join("/"));
    }
  }
  return [...folders].sort((a, b) => a.localeCompare(b));
}

/** Case-insensitive substring filter over paths; folder names match too. */
export function filterPaths(paths: string[], query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return paths;
  return paths.filter((p) => p.toLowerCase().includes(q));
}

/** Case-insensitive duplicate check for a candidate path against existing files. */
export function isDuplicatePath(candidate: string, existing: string[]): boolean {
  const lower = candidate.toLowerCase();
  return existing.some((p) => p.toLowerCase() === lower);
}

export function joinPath(folder: string, filename: string): string {
  return folder ? `${folder}/${filename}` : filename;
}
