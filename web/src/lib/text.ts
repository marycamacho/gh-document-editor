/**
 * A document's text, without losing anything the editor cannot show. Publishing
 * must store exactly what is there plus what the person typed (spec section 7).
 */

/** How the file marks the end of a line. The editor always works with "\n". */
type LineEnd = "\n" | "\r\n";

export interface DocumentText {
  /** What the editor shows. */
  text: string;
  lineEnd: LineEnd;
  /** Some programs start a file with an invisible mark. It is put back on publish. */
  mark: boolean;
}

const MARK = "\uFEFF";

/** Null when the file is not UTF-8. It could not be saved again without damage. */
export function decodeText(content: Uint8Array): DocumentText | null {
  let all: string;
  try {
    all = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(content);
  } catch {
    return null;
  }
  const mark = all.startsWith(MARK);
  const text = mark ? all.slice(1) : all;
  // Only when every line ends this way. A mixed file keeps its own, as characters.
  const windows = text.includes("\r\n") && !/(^|[^\r])\n|\r(?!\n)/.test(text);
  return windows
    ? { text: text.replaceAll("\r\n", "\n"), lineEnd: "\r\n", mark }
    : { text, lineEnd: "\n", mark };
}

/** What to store, from what the editor shows. */
export function encodeText({ text, lineEnd, mark }: DocumentText): string {
  return (mark ? MARK : "") + (lineEnd === "\n" ? text : text.replaceAll("\n", lineEnd));
}

/** The identifier git gives this content, which says which version of a document it is. */
export async function versionOf(content: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${content.length}\0`);
  const all = new Uint8Array(header.length + content.length);
  all.set(header);
  all.set(content, header.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", all));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
