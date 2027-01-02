import { afterEach, describe, expect, it } from "vitest";
import { drawDiagrams } from "./diagrams";
import { renderDocument } from "./render";

const source = { repository: "team/handbook", path: "docs/start.md" };

/** A page with each diagram's text, after drawing. */
async function drawn(...diagrams: string[]): Promise<HTMLElement> {
  const page = document.createElement("div");
  document.body.append(page);
  const blocks = diagrams.map((text) => `\`\`\`mermaid\n${text}\n\`\`\``);
  page.append(renderDocument([...blocks, "The end."].join("\n\n"), source));
  await drawDiagrams(page, source);
  return page;
}
afterEach(() => document.body.replaceChildren());

describe("a diagram", () => {
  it("is drawn in place of its text", async () => {
    const page = await drawn("flowchart LR\n A[Start] --> B[Finish]", "pie\n \"Dogs\" : 3");
    expect(page.querySelectorAll(".diagram svg")).toHaveLength(2);
    expect(page.querySelector("pre")).toBeNull();
    expect(page.querySelector("svg")?.textContent).toMatch(/Start/);
  });

  it("that cannot be drawn keeps its text, with a message, and the rest still shows", async () => {
    const page = await drawn("flowchart LR\n A -->", "flowchart LR\n C --> D");
    expect(page.querySelector(".diagram-note")?.textContent).toBe(
      "This diagram could not be drawn. Its text is shown instead.",
    );
    expect(page.querySelector(".diagram-note + pre")?.textContent).toMatch(/A -->/);
    expect(page.querySelectorAll(".diagram svg")).toHaveLength(1);
    expect(page.textContent).toMatch(/The end\./);
  });

  it("follows the same rules for links as the document", async () => {
    const page = await drawn(
      'flowchart LR\n A --> B\n A --> C\n click A href "next.md"\n click B href "https://example.com"\n click C href "javascript:alert(1)"',
    );
    const links = [...page.querySelectorAll("a")];
    expect(links.map((a) => [a.getAttribute("href"), a.getAttribute("target")])).toEqual([
      ["#/team/handbook/docs/next.md", null],
      ["https://example.com/", "_blank"],
    ]);
  });

  it("cannot run a script or load anything", async () => {
    const page = await drawn(
      '%%{init: {"securityLevel": "loose", "imageLabels": true, "themeCSS": "*{background:url(https://evil.test/css)}"}}%%\n' +
        "flowchart LR\n" +
        ' A["<img src=https://evil.test/a.png onerror=alert(1)>"] --> B["<script>alert(1)</script>"]\n' +
        ' C@{ img: "https://evil.test/b.png", label: "x" }\n' +
        ' click A call alert("x")',
    );
    expect(page.querySelector("image, img, script, style, foreignObject, use")).toBeNull();
    for (const element of page.querySelectorAll("*")) {
      for (const { name, value } of element.attributes) {
        expect(name).not.toMatch(/^on/);
        expect(value).not.toMatch(/evil\.test/);
      }
    }
  });
});
