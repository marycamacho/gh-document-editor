/** Naming a new document (spec section 4.6). */
import { titleToFilename } from "../../../src/lib/naming";
import { isDuplicatePath, joinPath } from "../../../src/lib/tree";
import { isDocumentPath } from "../../../shared/paths";

export const fileNameFor = titleToFilename;

// Windows cannot store a file with one of these in its name.
const NOT_IN_NAMES = /[\\/:*?"<>|\p{Cc}]/u;

/** What is wrong with the name, or null if it can be used. `taken`: paths already in use. */
export function nameProblem(name: string, folder: string, taken: string[]): string | null {
  if (!name) return "Give the document a file name.";
  if (!name.endsWith(".md") || name === ".md") return "The file name must end in .md";
  if (NOT_IN_NAMES.test(name)) {
    return 'The file name cannot contain any of these: \\ / : * ? " < > |';
  }
  if (!isDocumentPath(joinPath(folder, name))) return "The file name cannot start with a dot.";
  if (isDuplicatePath(joinPath(folder, name), taken)) {
    return "A document with this name is already in this folder. Choose another name.";
  }
  return null;
}
