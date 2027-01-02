import { describe, expect, it } from "vitest";
import { resolveLink } from "./links";

const from = { repository: "team/handbook", path: "docs/guides/start.md" };
const inApp = (rest: string) => ({ href: `#/team/handbook/${rest}`, newTab: false });
const outside = (href: string) => ({ href, newTab: true });

describe("a link in a document", () => {
  it.each([
    ["next.md", "docs/guides/next.md"],
    ["./next.md", "docs/guides/next.md"],
    ["../README.md", "docs/README.md"],
    ["/README.md", "README.md"],
    ["other.markdown", "docs/guides/other.markdown"],
    ["notes..md", "docs/guides/notes..md"],
    ["a%20b.md", "docs/guides/a%20b.md"],
    ["a b.md", "docs/guides/a%20b.md"],
    ["next.md?plain=1#Part%202", "docs/guides/next.md#Part%202"],
    ["#part", "docs/guides/start.md#part"],
  ])("%s opens a document in the app", (href, expected) => {
    expect(resolveLink(href, from)).toEqual(inApp(expected));
  });

  it.each([
    ["https://example.com/a?b#c", "https://example.com/a?b#c"],
    ["//example.com/a.md", "https://example.com/a.md"],
    ["mailto:someone@example.com", "mailto:someone@example.com"],
    ["../plan.pdf", "https://github.com/team/handbook/blob/HEAD/docs/plan.pdf"],
    ["../", "https://github.com/team/handbook/blob/HEAD/docs"],
    ["../../src/a b.ts#L3", "https://github.com/team/handbook/blob/HEAD/src/a%20b.ts#L3"],
    ["/.github/notes.md", "https://github.com/team/handbook/blob/HEAD/.github/notes.md"],
  ])("%s opens in a new tab", (href, expected) => {
    expect(resolveLink(href, from)).toEqual(outside(expected));
  });

  it.each(["", "  ", "javascript:alert(1)", "data:text/html,x", "vbscript:x", "../../../up.md", "https://"])(
    "%j leads nowhere",
    (href) => {
      expect(resolveLink(href, from)).toBeNull();
    },
  );

  it("never points at the app's own service", () => {
    for (const href of ["/auth/sign-in", "/api/session", "\\\\evil.test\\a", "/\\evil.test"]) {
      expect(resolveLink(href, from)?.href).toMatch(/^https:\/\/github\.com\/team\/handbook\/blob\//);
    }
  });
});
