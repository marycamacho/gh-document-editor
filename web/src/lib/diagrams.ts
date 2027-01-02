/**
 * Draws Mermaid diagrams. Mermaid is a large library, so it loads only when a
 * document has a diagram. It turns text into SVG without touching the page. The
 * result is sanitized again here before it is shown.
 */
import DOMPurify, { type Config } from "dompurify";
import { applyLink, type Source } from "./links";
import { diagramBlocks } from "./render";

const RULES: Config & { RETURN_DOM_FRAGMENT: true } = {
  USE_PROFILES: { svg: true, svgFilters: true },
  // `a` is not in DOMPurify's list for SVG. Its address is checked by applyLink().
  ADD_TAGS: ["a"],
  ADD_ATTR: ["href"],
  FORBID_TAGS: ["animate", "foreignObject", "image", "script", "set", "style", "use"],
  ALLOW_DATA_ATTR: false,
  RETURN_DOM_FRAGMENT: true,
};

let nextId = 0;

async function draw(text: string, width: number, source: Source): Promise<SVGSVGElement> {
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    imageLabels: false,
    fontFamily: "system-ui, sans-serif",
  });
  const { svg, ...size } = await mermaid.render(`diagram-${nextId++}`, text, {
    availableWidth: width,
  });
  const content = DOMPurify.sanitize(svg, RULES);
  const drawing = content?.querySelector("svg");
  if (!content || !drawing) throw new Error("No drawing");
  for (const link of content.querySelectorAll("a")) applyLink(link, source);
  // The content security policy blocks style attributes, and allows the same
  // styles when the app's own script sets them.
  for (const element of content.querySelectorAll<SVGElement>("[style]")) {
    const styles = element.getAttribute("style") ?? "";
    element.removeAttribute("style");
    element.style.cssText = styles;
  }
  // Full size, so its text stays readable on a phone. A wide one scrolls sideways.
  drawing.setAttribute("width", String(size.width));
  drawing.setAttribute("height", String(size.height));
  drawing.style.maxWidth = "none";
  return drawing;
}

/** Replaces each diagram's text in `container` with the drawing, one at a time. */
export async function drawDiagrams(container: HTMLElement, source: Source): Promise<void> {
  for (const block of diagramBlocks(container)) {
    if (!block.isConnected) return;
    try {
      const drawing = await draw(block.textContent ?? "", container.clientWidth, source);
      const box = document.createElement("div");
      box.className = "wide-content diagram";
      box.tabIndex = 0;
      box.append(drawing);
      block.replaceWith(box);
    } catch {
      const note = document.createElement("p");
      note.className = "diagram-note";
      note.textContent = "This diagram could not be drawn. Its text is shown instead.";
      block.before(note);
    }
  }
}
