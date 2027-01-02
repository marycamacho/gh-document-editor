/**
 * Which paths in a repository Wordwell works with (spec sections 3.4 and 6). The
 * service checks every path it is given with these. The web app uses them only
 * to decide where a link goes.
 */

/** Made by the app in a new folder, because git cannot store an empty one. */
export const FOLDER_MARKER = ".gitkeep";

/**
 * No empty part, and no part that starts with a dot. That covers `..`, which means
 * "the folder above". Two dots inside a name, as in `notes..md`, are fine.
 */
export function isPlainPath(path: string): boolean {
  return path.split("/").every((part) => part && !part.startsWith("."));
}

export const folderOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf("/"), 0));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Every ending GitHub treats as markdown, in any letter case. */
const MARKDOWN_ENDING = /\.(md|markdown|mdown|mkdn?|mdwn)$/i;

export function isDocumentPath(path: string): boolean {
  return MARKDOWN_ENDING.test(path) && isPlainPath(path);
}

/** The folder a `.gitkeep` file marks, or null if `path` is not one in a folder the app shows. */
export function markedFolder(path: string): string | null {
  if (!path.endsWith(`/${FOLDER_MARKER}`)) return null;
  const folder = path.slice(0, -FOLDER_MARKER.length - 1);
  return isPlainPath(folder) ? folder : null;
}

/** Git's identifier for some content. */
export const VERSION = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
