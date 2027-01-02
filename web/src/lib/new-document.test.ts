import { describe, expect, it } from "vitest";
import { fileNameFor, nameProblem } from "./new-document";

const taken = ["docs/Guide.md", "README.md"];

describe("the name of a new document", () => {
  it("is made from the title", () => {
    expect(fileNameFor("Quarterly Goals: 2027!")).toBe("quarterly-goals-2027.md");
  });

  it.each(["notes.md", "Notes from Ana.md", "日本語.md", "v1..v2.md"])("can be %s", (name) => {
    expect(nameProblem(name, "docs", taken)).toBeNull();
  });

  it.each([
    ["", /Give the document a file name/],
    ["notes", /must end in \.md/],
    ["notes.markdown", /must end in \.md/],
    [".md", /must end in \.md/],
    [".notes.md", /cannot start with a dot/],
    ["a/b.md", /cannot contain/],
    ["what?.md", /cannot contain/],
    ["guide.md", /already in this folder/],
    ["GUIDE.md", /already in this folder/],
  ])("cannot be %j", (name, expected) => {
    expect(nameProblem(name, "docs", taken)).toMatch(expected);
  });

  it("can keep the ending that a renamed document has", () => {
    expect(nameProblem("new.markdown", "", taken, ".markdown")).toBeNull();
    expect(nameProblem("new.md", "", taken, ".markdown")).toBeNull();
    expect(nameProblem("new.txt", "", taken, ".markdown")).toMatch(/must end in .md or .markdown/);
  });

  it("can be the same as one in another folder", () => {
    expect(nameProblem("guide.md", "", taken)).toBeNull();
  });
});
