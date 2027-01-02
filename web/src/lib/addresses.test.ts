import { describe, expect, it } from "vitest";
import { addressesIn } from "./addresses";

const found = (text: string) =>
  addressesIn(text).map((a) => [text.slice(a.from, a.to), a.kind, a.means]);

describe("the addresses in a document", () => {
  it.each([
    ['[a](b.md "Title")', "b.md", "b.md"],
    ["![a](../pic.png)", "../pic.png", "../pic.png"],
    ["[a](<my file.md>)", "my file.md", "my file.md"],
    ["[a](my%20file.md)", "my%20file.md", "my file.md"],
    ["[a](b.md?x=1#part)", "b.md", "b.md"],
    ["[a](b\\(1\\).md)", "b\\(1\\).md", "b(1).md"],
    ["[a](b&amp;c.md)", "b&amp;c.md", "b&c.md"],
    ["[a](b&#40;c.md#x)", "b&#40;c.md", "b(c.md"],
    ["[a][r]\n\n[r]: b.md 'T'", "b.md", "b.md"],
    ["| a |\n|---|\n| [a](b.md) |", "b.md", "b.md"],
    ["- x\n  > [a](b.md)", "b.md", "b.md"],
    ['<p align="center"><img width=3 src="a.png"></p>', "a.png", "a.png"],
    ["text <a href='b.md#x'>b</a>", "b.md", "b.md"],
    ["<img src=a.png>", "a.png", "a.png"],
    ['<img src=" a&amp;b.png ">', "a&amp;b.png", "a&b.png"],
  ])("%j", (text, written, means) => {
    expect(found(text)).toEqual([[written, "path", means]]);
  });

  it.each(["- [x][Plan](plan.md)", "See [1][Plan](plan.md 'T').\r\n", "![x][Plan](plan.md)", "[a][Plan](<plan.md>)"])(
    "finds a link right after other brackets in %j",
    (text) => {
      expect(found(text)).toEqual([["plan.md", "path", "plan.md"]]);
    },
  );

  it("does not take the text of a link for an address", () => {
    expect(found("[jo@example.com](b.md) ![www.example.com]( <c.md> )")).toEqual([
      ["b.md", "path", "b.md"],
      ["c.md", "path", "c.md"],
    ]);
  });

  it("does not find one after a link that is defined elsewhere", () => {
    expect(found("[x][Plan](plan.md)\n\n[plan]: other.md").map(([written]) => written)).toEqual(["other.md"]);
  });

  it("keeps the order of the text", () => {
    expect(found("[1][A](a.md) [B](b.md) [2][C](c.md)").map(([written]) => written)).toEqual(["a.md", "b.md", "c.md"]);
  });

  it("includes an image inside a link", () => {
    expect(found("[![a](c.svg)](d.md)").map(([written]) => written).sort()).toEqual(["c.svg", "d.md"]);
  });

  it("tells web addresses apart", () => {
    const text = "[a](https://x.test/b.md) <https://y.test> [m](mailto:a@b.test) [s](//x.test/b.md)";
    expect(addressesIn(text).map((a) => a.kind)).toEqual(["web", "web", "web", "web"]);
  });

  it.each([
    "`[a](b.md)`",
    "```\n[a](b.md)\n```",
    "~~~md\n<img src='a.png'>\n~~~",
    "```\r\n[a](b.md)\r\n```\r\n",
    "    [a](b.md)",
    "```mermaid\nclick A \"b.md\"\n```",
    "<!-- [a](b.md) -->",
    "<div>\n<!-- <img src='a.png'> -->\n</div>",
    "\\[a](b.md)",
    "Write to jo@example.com or <jo@example.com>, or see www.example.com",
    '<img alt="use src=foo.md here" title=\' href="b.md"\'>',
    "[a](#part)",
    "[a]()",
  ])("has none in %j", (text) => {
    expect(found(text)).toEqual([]);
  });

  it("keeps the right places with Windows line ends", () => {
    expect(found("# A\r\n\r\n```\r\nx\r\n```\r\n\r\n[a](b.md)\r\n[r]: c.md\r\n")).toEqual([
      ["b.md", "path", "b.md"],
    ]);
    expect(found("# A\r\n\r\n[a][r]\r\n\r\n[r]: c.md\r\n")).toEqual([["c.md", "path", "c.md"]]);
  });

  it("does not take a list of addresses apart", () => {
    const [list] = addressesIn('<img srcset="a.png 1x, b.png 2x">');
    expect(list).toMatchObject({ several: true, written: "a.png 1x, b.png 2x" });
    expect(addressesIn('<source srcset="a.png">')[0]).toMatchObject({ several: false });
  });

  it("stays fast with text made to be slow", () => {
    const start = Date.now();
    addressesIn(`<div>${"<a href='".repeat(20_000)}`);
    addressesIn(`<div>${"<a x ".repeat(20_000)}`);
    addressesIn("[a](".repeat(5_000));
    expect(Date.now() - start).toBeLessThan(3_000);
  });
});
