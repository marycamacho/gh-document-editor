/**
 * Finds the addresses of links and images in a document's text, with their exact
 * places, so that one can be changed without touching anything else (spec section
 * 4.9). Code and comments are skipped.
 */
import { GFM, parser } from "@lezer/markdown";
import { decoded } from "./links";

export interface Address {
  /** Where the part that names a file is in the text, without what follows `?` or `#`. */
  from: number;
  to: number;
  /** The whole address, as the document has it. */
  written: string;
  /** What it means: a web address, or a path in the repository without percent signs. */
  kind: "web" | "path";
  means: string;
  /** Several addresses in one, which the app does not take apart. */
  several: boolean;
}

const markdown = parser.configure(GFM);

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00A0" };

function character(entity: string, name: string): string {
  const number = /^#(?:x([\da-f]{1,6})|(\d{1,7}))$/i.exec(name);
  if (!number) return NAMED[name] ?? entity;
  const code = number[1] ? parseInt(number[1], 16) : Number(number[2]);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
}

/** What is written, without the ways markdown and HTML have to write special characters. */
function plain(written: string, isHtml: boolean): string {
  return written.replace(
    /\\([!-/:-@[-`{-~])|&(#?\w+);/g,
    (all: string, escaped: string | undefined, name: string | undefined) =>
      name ? character(all, name) : isHtml ? all : escaped!,
  );
}

/** The part before `?` or `#`. An escaped one, or one in `&#40;`, does not end it. */
const FILE_PART = /^(?:\\.|&#?\w+;|[^?#])*/s;
const WEB = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

function addressAt(text: string, from: number, to: number, isHtml: boolean, several = false) {
  const all = text.slice(from, to);
  const written = all.trim();
  from += all.indexOf(written);
  const [file] = FILE_PART.exec(written)!;
  const isWeb = WEB.test(written);
  return {
    from,
    to: from + file.length,
    written,
    kind: isWeb ? "web" : "path",
    means: isWeb ? plain(written, isHtml) : decoded(plain(file, isHtml)),
    several,
  } satisfies Address;
}

/** A tag that can hold an address. Nothing in it can match in two ways, so this stays fast. */
const TAG = /<(?:a|img|source|video|audio)\s(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
const ATTRIBUTE = /\s(href|src|srcset|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/gi;

function* addressesInHtml(text: string, start: number, end: number): Generator<Address> {
  // Comments keep their length, so that places stay right.
  const html = text.slice(start, end).replace(/<!--.*?(?:-->|$)/gs, (c) => " ".repeat(c.length));
  for (const tag of html.matchAll(TAG)) {
    for (const match of tag[0].matchAll(ATTRIBUTE)) {
      const [all, name, double, single, bare] = match;
      const value = double ?? single ?? bare ?? "";
      const isQuoted = bare === undefined;
      const to = start + tag.index + match.index + all.length - (isQuoted ? 1 : 0);
      const several = name!.toLowerCase() === "srcset" && /[\s,]/.test(value.trim());
      yield addressAt(text, to - value.length, to, true, several);
    }
  }
}

/** In the order they are in the text. */
export function addressesIn(text: string): Address[] {
  const found: Address[] = [];
  // The parser expects "\n" alone. A space keeps every place the same.
  markdown.parse(text.replaceAll("\r", " ")).iterate({
    enter: ({ name, from, to }) => {
      if (name === "HTMLBlock" || name === "HTMLTag") found.push(...addressesInHtml(text, from, to));
      else if (name === "URL") {
        const inBrackets = text[from] === "<" && text[to - 1] === ">";
        found.push(addressAt(text, inBrackets ? from + 1 : from, inBrackets ? to - 1 : to, false));
      }
    },
  });
  return found.filter((a) => a.means !== "");
}
