import { isDocumentPath } from "../../../shared/paths";
import { routeTo } from "./route";

/** The document a link is in. */
export interface Source {
  /** "owner/name" */
  repository: string;
  path: string;
}

export interface Target {
  href: string;
  newTab: boolean;
}

const OUTSIDE_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

function outside(address: string): Target | null {
  try {
    const url = new URL(address);
    return OUTSIDE_PROTOCOLS.has(url.protocol) ? { href: url.href, newTab: true } : null;
  } catch {
    return null;
  }
}

/** Without percent signs, or as it is if they are not right. */
export function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The path a relative address means, or null if it leads out of the repository. */
export function pathFrom(source: string, relative: string): string | null {
  const parts = relative.startsWith("/") ? [] : source.split("/").slice(0, -1);
  for (const part of relative.split("/")) {
    if (part === "..") {
      if (parts.pop() === undefined) return null;
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/**
 * Where a link in a document goes (spec section 4.2): a document in the same
 * repository opens in the app, and anything else in a new tab. A file the app
 * does not show opens on GitHub. Null when the link leads nowhere.
 */
export function resolveLink(href: string, source: Source): Target | null {
  const address = href.trim();
  if (!address) return null;
  if (address.startsWith("//")) return outside(`https:${address}`);
  if (/^[a-z][a-z\d+.-]*:/i.test(address)) return outside(address);

  const [beforeAnchor = "", anchor = ""] = address.split("#", 2);
  const relative = decoded(beforeAnchor.split("?", 1)[0] ?? "");
  const path = relative ? pathFrom(source.path, relative) : source.path;
  if (path === null) return null;
  if (isDocumentPath(path)) {
    return { href: routeTo(source.repository, path, decoded(anchor)), newTab: false };
  }
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return {
    href: `https://github.com/${source.repository}/blob/HEAD/${encoded}${anchor && `#${anchor}`}`,
    newTab: true,
  };
}

/** Points `link` at the place it means. A link that leads nowhere becomes plain text. */
export function applyLink(link: Element, source: Source): void {
  const target = resolveLink(link.getAttribute("href") ?? "", source);
  for (const name of ["href", "xlink:href", "target", "rel"]) link.removeAttribute(name);
  if (!target) return;
  link.setAttribute("href", target.href);
  if (!target.newTab) return;
  link.setAttribute("target", "_blank");
  link.setAttribute("rel", "noopener noreferrer");
}
