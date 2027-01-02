/**
 * Turns a document's markdown into page content. Documents come from other
 * people, so everything is sanitized, and nothing in a document may load
 * anything or look like part of the app (spec section 6).
 */
import DOMPurify, { type Config } from "dompurify";
import { marked } from "marked";
import { applyLink, type Source } from "./links";

/** DOMPurify puts this before ids and names, so a document cannot imitate the app's own. */
const ID_PREFIX = "user-content-";

const RULES: Config & { RETURN_DOM_FRAGMENT: true } = {
  USE_PROFILES: { html: true },
  // Anything that loads something, takes input, or covers the page. Images are
  // replaced by their descriptions below, before they reach the page.
  FORBID_TAGS: [
    "area",
    "audio",
    "button",
    "dialog",
    "form",
    "map",
    "picture",
    "select",
    "source",
    "style",
    "textarea",
    "track",
    "video",
  ],
  FORBID_ATTR: ["autofocus", "background", "popover", "poster", "srcset", "style", "tabindex"],
  ALLOW_DATA_ATTR: false,
  SANITIZE_NAMED_PROPS: true,
  // The fragment belongs to a document that is not shown, so nothing in it loads.
  RETURN_DOM_FRAGMENT: true,
};

/** The anchor GitHub gives a heading, so links written for GitHub work here too. */
function anchorFor(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replaceAll(" ", "-");
}

function addHeadingAnchors(content: DocumentFragment): void {
  const seen = new Map<string, number>();
  for (const heading of content.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const anchor = anchorFor(heading.textContent ?? "");
    const count = seen.get(anchor) ?? 0;
    seen.set(anchor, count + 1);
    if (anchor && !heading.id) heading.id = ID_PREFIX + (count ? `${anchor}-${count}` : anchor);
  }
}

/** The heading or named place in `container` that a link's anchor means. */
export function findAnchor(container: Element, anchor: string): Element | null {
  const names = [ID_PREFIX + anchor, ID_PREFIX + anchor.toLowerCase()];
  const places = [...container.querySelectorAll("[id], [name]")];
  return (
    places.find((e) => names.includes(e.id) || names.includes(e.getAttribute("name") ?? "")) ?? null
  );
}

/** Images come after version 1.0 (spec section 4.10). */
function describeImage(image: Element): void {
  const note = image.ownerDocument.createElement("span");
  note.className = "image-note";
  const description = image.getAttribute("alt")?.trim();
  note.textContent = `${description ? `Image: ${description}` : "Image without a description"} (images are not shown yet)`;
  image.replaceWith(note);
}

/** Lets wide content scroll sideways on its own, including by keyboard. */
function makeScrollable(content: DocumentFragment): void {
  for (const pre of content.querySelectorAll("pre")) pre.tabIndex = 0;
  for (const table of content.querySelectorAll("table")) {
    const box = content.ownerDocument.createElement("div");
    box.className = "wide-content";
    box.tabIndex = 0;
    table.replaceWith(box);
    box.append(table);
  }
}

/**
 * Settings that some websites made from documents keep at the top of a file,
 * between two lines of dashes. The first line that is not a comment has to be a
 * setting, because a document can also start with a line across the page.
 */
const SETTINGS =
  /^\uFEFF?---[ \t]*\r?\n((?:#.*\r?\n)*[\w"'][^:\r\n]*:(?:[ \t].*)?\r?\n(?:.*\r?\n)*?)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

/** Closed until the person opens it, because readers rarely need it. */
function settingsBox(content: DocumentFragment, settings: string): HTMLElement {
  const page = content.ownerDocument;
  const box = page.createElement("details");
  box.className = "document-settings";
  const label = page.createElement("summary");
  label.textContent = "Document settings";
  const text = page.createElement("pre");
  text.textContent = settings;
  box.append(label, text);
  return box;
}

const DIAGRAM = "language-mermaid";

export function renderDocument(markdown: string, source: Source): DocumentFragment {
  const [block = "", settings] = SETTINGS.exec(markdown) ?? [];
  const html = marked.parse(markdown.slice(block.length), { gfm: true, async: false });
  const content = DOMPurify.sanitize(html, RULES) ?? document.createDocumentFragment();

  for (const image of content.querySelectorAll("img")) describeImage(image);
  for (const input of content.querySelectorAll("input")) {
    // The tick boxes of a task list. They cannot be changed here.
    if (input.type === "checkbox") input.disabled = true;
    else input.remove();
  }
  // A class from a document could make its content look like part of the app.
  for (const element of content.querySelectorAll("[class]")) {
    if (element.className === "image-note") continue;
    const isDiagram = element.matches("pre > code") && element.classList.contains(DIAGRAM);
    element.removeAttribute("class");
    if (isDiagram) element.className = DIAGRAM;
  }
  for (const link of content.querySelectorAll("a[href]")) applyLink(link, source);
  addHeadingAnchors(content);
  if (settings) content.prepend(settingsBox(content, settings));
  makeScrollable(content);
  return content;
}

/** The blocks that hold a diagram's text. */
export function diagramBlocks(container: ParentNode): HTMLPreElement[] {
  return [...container.querySelectorAll(`pre > code.${DIAGRAM}`)].map(
    (code) => code.parentElement as HTMLPreElement,
  );
}
