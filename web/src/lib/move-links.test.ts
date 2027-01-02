import { describe, expect, it } from "vitest";
import { addressesIn } from "./addresses";
import { documentsLinkingTo, planMove, type Reading } from "./move-links";

function reading(texts: Record<string, string>, otherFiles: string[] = []): Reading {
  const paths = new Set([""]);
  for (const path of [...Object.keys(texts), ...otherFiles]) {
    const parts = path.split("/");
    parts.forEach((_, i) => paths.add(parts.slice(0, i + 1).join("/")));
  }
  const documents = Object.entries(texts).map(([path, text]) => ({
    path, text, version: "", executable: false, editable: true, addresses: addressesIn(text),
  }));
  return { seen: "1", paths, documents };
}
const plan = (r: Reading, from: string, to: string) => {
  const { changed, left } = planMove(r, { from, to }, "team/handbook");
  return { changed: Object.fromEntries(changed.map((c) => [c.path, c.text])), left };
};
/** The address in `document` after the move, when it holds only `[a](<address>)`. */
function after(document: string, address: string, from: string, to: string, files: string[]) {
  const text = `[a](${address})`;
  const result = plan(reading({ [document]: text }, files), from, to);
  expect(result.left).toEqual([]);
  const [changed = text] = Object.values(result.changed);
  return changed.slice(4, -1);
}

describe("links when a document moves", () => {
  const files = ["docs/b.md", "docs/pic.png", "README.md", "plans/x.md"];
  it.each([
    ["b.md", "../docs/b.md"],
    ["./b.md", "../docs/b.md"],
    ["pic.png", "../docs/pic.png"],
    // Still right, so it is left as it is.
    ["../plans/x.md#part", "../plans/x.md#part"],
    ["../README.md", "../README.md"],
    ["/docs/b.md", "/docs/b.md"],
    ["a.md#part", "a.md#part"],
    ["../docs/a.md", "a.md"],
    ["./", "../docs/"],
    ["#part", "#part"],
    ["https://x.test/b.md", "https://x.test/b.md"],
  ])("inside it, %s becomes %s", (address, expected) => {
    expect(after("docs/a.md", address, "docs/a.md", "plans/a.md", files)).toBe(expected);
  });

  it.each([
    ["README.md", "docs/a.md", "plans/new name.md", "plans/new%20name.md"],
    ["README.md", "docs/a.md?plain=1#x", "plans/a.md", "plans/a.md?plain=1#x"],
    ["README.md", "./docs/a.md", "plans/a.md", "./plans/a.md"],
    ["README.md", "/docs/a.md", "plans/a.md", "/plans/a.md"],
    ["docs/b.md", "a.md", "a.md", "../a.md"],
    ["docs/b.md", "a.md", "docs/ü (1)|&%.md", "ü%20%281%29%7C%26%25.md"],
    ["docs/b.md", "a.md", "docs/c: d.md", "c%3A%20d.md"],
    ["docs/b.md", "A.md", "docs/c.md", "A.md"],
  ])("in %s, %s after a move to %s becomes %s", (document, address, to, expected) => {
    expect(after(document, address, "docs/a.md", to, ["docs/a.md", "plans/x.md"])).toBe(expected);
  });
});

describe("links when a folder is renamed", () => {
  it("keeps those that still work, and changes the others", () => {
    const texts = {
      "docs/a.md": "[in](deep/b.md) [full](/docs/deep/b.md) [out](../README.md) [round](../docs/c.png)",
      "docs/deep/b.md": "![up](../c.png)",
      "README.md": "[a](docs/a.md) ![c](docs/c.png) [folder](docs/) [other](docs-old/x.md)",
    };
    expect(plan(reading(texts, ["docs/c.png", "docs-old/x.md"]), "docs", "manual")).toEqual({
      changed: {
        "manual/a.md": "[in](deep/b.md) [full](/manual/deep/b.md) [out](../README.md) [round](c.png)",
        "README.md": "[a](manual/a.md) ![c](manual/c.png) [folder](manual/) [other](docs-old/x.md)",
      },
      left: [],
    });
  });
});

describe("everything but the address", () => {
  it("stays exactly the same", () => {
    const text = (address: string) =>
      `\uFEFF#  Odd   \r\n\r\n* [a]( ${address}#p  'T' )  \n\t\`[a](a.md)\`\r\n\n<img  SRC='${address}' >\n\n    [a](a.md)\n\n[r]:   ${address}\n\n\n`;
    const { changed } = plan(reading({ "docs/b.md": text("a.md"), "docs/a.md": "" }), "docs/a.md", "a.md");
    expect(changed).toEqual({ "docs/b.md": text("../a.md") });
  });

  it("keeps a way of writing that starts here", () => {
    expect(after("docs/a.md", "./deep/x.md", "docs/a.md", "docs/deep/a.md", ["docs/deep/x.md"])).toBe("./x.md");
    expect(after("docs/a.md", "deep/", "docs/a.md", "docs/deep/a.md", ["docs/deep/x.md"])).toBe("./");
  });

  it("is not touched when no link changes", () => {
    const { changed } = plan(reading({ "a.md": "[b](b.md)", "b.md": "x" }), "a.md", "c.md");
    expect(changed).toEqual({});
  });
});

describe("links that cannot be worked out", () => {
  const left = (texts: Record<string, string>, to = "plans/a.md") =>
    plan(reading(texts, ["docs/pic.png"]), "docs/a.md", to).left.map((l) => `${l.document}: ${l.address}`);

  it("are listed when the move changes what they mean", () => {
    expect(left({ "docs/a.md": "[x](gone.md#p) [y](../../../issues) [z](/gone.md)" })).toEqual([
      "plans/a.md: gone.md#p",
      "plans/a.md: ../../../issues",
    ]);
    expect(left({ "docs/a.md": "[x](gone.md) [y](../../../issues)" }, "docs/c.md")).toEqual([]);
  });

  it("are not listed in documents where they did not work before either", () => {
    expect(left({ "docs/a.md": "", "b.md": "[x](gone.md)" })).toEqual([]);
  });

  it("are listed when they leave out the ending of the document", () => {
    expect(left({ "docs/a.md": "", "b.md": "[x](docs/a) [y](/docs/a#p) [z](docs/b)" })).toEqual([
      "b.md: docs/a",
      "b.md: /docs/a#p",
    ]);
  });

  it("are listed when they are web addresses of this repository on GitHub", () => {
    const github = "https://github.com/Team/Handbook";
    const moved = [
      `${github}/blob/main/docs/a.md#p`,
      `${github}/blob/feature/x/docs/a.md`,
      "https://raw.githubusercontent.com/team/handbook/main/docs/a.md",
    ];
    const others = [
      `${github}/blob/${"a".repeat(40)}/docs/a.md`,
      `${github}/blob/main/docs/pic.png`,
      `${github}/issues/1`,
      "https://github.com/team/other/blob/main/docs/a.md",
      "https://example.com/team/handbook/blob/main/docs/a.md",
    ];
    const text = [...moved, ...others].map((a) => `[x](${a})`).join(" ");
    expect(left({ "docs/a.md": "", "b.md": text })).toEqual(moved.map((a) => `b.md: ${a}`));
  });

  it("are listed when they hold several addresses", () => {
    expect(left({ "docs/a.md": '<img srcset="pic.png 1x, pic.png 2x">' })).toHaveLength(1);
  });

  it("are listed when the document is not UTF-8, which is not changed", () => {
    const before = reading({ "docs/a.md": "", "b.md": "[x](docs/a.md)" });
    before.documents[1]!.editable = false;
    expect(plan(before, "docs/a.md", "a.md")).toEqual({
      changed: {},
      left: [{ document: "b.md", address: "docs/a.md" }],
    });
  });
});

describe("the documents that link to one", () => {
  it("do not include one that links to a folder with the same name", () => {
    const before = reading({ "docs/guide.md": "", "docs/guide/x.md": "", "docs/b.md": "[x](guide/)" });
    expect(documentsLinkingTo(before, "docs/guide.md", "team/handbook")).toEqual([]);
  });

  it("are found, without the document itself", () => {
    const texts = {
      "docs/a.md": "[me](a.md)",
      "docs/b.md": "[x](a.md#p) [again](a.md)",
      "README.md": "[x](/docs/a)",
      "web.md": "https://github.com/team/handbook/blob/main/docs/a.md",
      "no.md": "`[x](docs/a.md)` [y](a.md)",
    };
    expect(documentsLinkingTo(reading(texts), "docs/a.md", "team/handbook")).toEqual([
      "docs/b.md",
      "README.md",
      "web.md",
    ]);
  });
});
