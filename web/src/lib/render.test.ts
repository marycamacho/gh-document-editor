import { describe, expect, it } from "vitest";
import { diagramBlocks, findAnchor, renderDocument } from "./render";

function render(markdown: string): HTMLElement {
  const page = document.createElement("div");
  page.append(renderDocument(markdown, { repository: "team/handbook", path: "docs/start.md" }));
  return page;
}

describe("a document", () => {
  it("shows its formatting, tables and task lists", () => {
    const page = render("# Title\n\n**bold**\n\n| a |\n|---|\n| b |\n\n- [x] done\n- [ ] not yet\n");
    expect(page.querySelector("h1")?.textContent).toBe("Title");
    expect(page.querySelector("strong")?.textContent).toBe("bold");
    expect(page.querySelector(".wide-content > table td")?.textContent).toBe("b");
    const boxes = [...page.querySelectorAll("input")];
    expect(boxes.map((b) => [b.type, b.checked, b.disabled])).toEqual([
      ["checkbox", true, true],
      ["checkbox", false, true],
    ]);
  });

  it("shows an image's description in place of the image", () => {
    const page = render('![Our office](../office.png)\n\n<img src="https://evil.test/x.png">');
    expect(page.querySelector("img")).toBeNull();
    expect([...page.querySelectorAll(".image-note")].map((n) => n.textContent)).toEqual([
      "Image: Our office (images are not shown yet)",
      "Image without a description (images are not shown yet)",
    ]);
  });

  it("opens links to documents in the app, and others in a new tab without access to it", () => {
    const page = render("[next](next.md) [site](https://example.com) [bad](../../up.md)");
    const [next, site, bad] = page.querySelectorAll("a");
    expect(next!.getAttribute("href")).toBe("#/team/handbook/docs/next.md");
    expect(next!.hasAttribute("target")).toBe(false);
    expect(site!.target).toBe("_blank");
    expect(site!.rel).toBe("noopener noreferrer");
    expect(bad!.hasAttribute("href")).toBe(false);
  });

  it("gives headings the anchors GitHub does", () => {
    const page = render("# What's new?\n\n## Part 2\n\n## Part 2\n\n<a name='Named'></a>\n");
    expect(findAnchor(page, "whats-new")?.tagName).toBe("H1");
    expect(findAnchor(page, "part-2")).toBe(page.querySelectorAll("h2")[0]);
    expect(findAnchor(page, "part-2-1")).toBe(page.querySelectorAll("h2")[1]);
    expect(findAnchor(page, "Named")?.tagName).toBe("A");
    expect(findAnchor(page, "missing")).toBeNull();
  });

  it("marks only Mermaid blocks as diagrams", () => {
    const page = render("```mermaid\nflowchart LR\n A --> B\n```\n\n```js\nlet a;\n```\n");
    expect(diagramBlocks(page).map((b) => b.textContent)).toEqual(["flowchart LR\n A --> B\n"]);
  });
});

describe("settings at the top of a document", () => {
  const box = (page: HTMLElement) => page.querySelector("details.document-settings");

  it.each(["\n", "\r\n"])("are in a closed box, and not part of the text", (end) => {
    const page = render(["---", "title: Team <b>handbook</b>", "tags:", "  - a", "---", "# Welcome", ""].join(end));
    expect(page.firstElementChild).toBe(box(page));
    expect(box(page)?.hasAttribute("open")).toBe(false);
    expect(box(page)?.querySelector("summary")?.textContent).toBe("Document settings");
    expect(box(page)?.querySelector("pre")?.textContent).toContain("title: Team <b>handbook</b>");
    expect([...page.querySelectorAll("h1, h2")].map((h) => h.textContent)).toEqual(["Welcome"]);
  });

  it.each([
    "---\n\nNote: text\n\n---\n\nMore\n",
    "---\nJust text\n---\n",
    "---\ntitle: never closed\n",
    "# Title\n\n---\ntitle: later\n---\n",
    "---\nhttps://example.com\n---\n",
  ])("are not seen in %j", (markdown) => {
    expect(box(render(markdown))).toBeNull();
  });

  it("stay fast with text made to be slow", () => {
    const start = performance.now();
    render(`---\na: b\n${"#x\n".repeat(20_000)}`);
    render(`---\n${"#x\n".repeat(20_000)}`);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("a hostile document", () => {
  it.each([
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "<svg onload=alert(1)><script>alert(1)</script></svg>",
    "<a href='javascript:alert(1)'>x</a>",
    "[x](javascript:alert(1))",
    "<iframe src='https://evil.test'></iframe>",
    "<object data='https://evil.test'></object><embed src='https://evil.test'>",
    "<math><mtext><style><img src=x onerror=alert(1)></style></mtext></math>",
    "<details open ontoggle=alert(1)>x</details>",
  ])("cannot run a script: %s", (html) => {
    const page = render(html);
    expect(page.querySelector("script, iframe, object, embed, svg, math, img, style")).toBeNull();
    for (const element of page.querySelectorAll("*")) {
      for (const { name, value } of element.attributes) {
        expect(name).not.toMatch(/^on/);
        expect(value).not.toMatch(/javascript:/i);
      }
    }
  });

  it("cannot load anything", () => {
    const page = render(
      [
        "<video src='https://evil.test/v' poster='https://evil.test/p'></video>",
        "<audio src='https://evil.test/a'></audio>",
        "<picture><source srcset='https://evil.test/s'><img src='https://evil.test/i'></picture>",
        "<table background='https://evil.test/b'><tr><td background='/auth/sign-in'>x</td></tr></table>",
        "<p style='background:url(https://evil.test/c)'>x</p>",
        "<input type=image src='https://evil.test/n'>",
        "<link rel=stylesheet href='https://evil.test/l'><style>@import 'https://evil.test/m'</style>",
      ].join("\n\n"),
    );
    expect(page.innerHTML).not.toMatch(/evil\.test|sign-in/);
  });

  it("cannot look like part of the app, or take input", () => {
    const page = render(
      "<form action='https://evil.test'><input name=password><button>Sign in</button></form>\n\n" +
        "<div class='button' id='app' style='position:fixed'>x</div>\n\n<dialog open>x</dialog>",
    );
    expect(page.querySelector("form, button, dialog, input, [class], [style]")).toBeNull();
    expect(page.querySelector("#app")).toBeNull();
  });
});
