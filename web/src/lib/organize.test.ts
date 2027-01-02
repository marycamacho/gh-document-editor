import { describe, expect, it } from "vitest";
import type { TreeAnswer } from "../../../shared/api";
import { contentsOf, folderNameProblem, pathAfter, treeAfter } from "./organize";

const tree: TreeAnswer = {
  repository: { owner: "team", name: "handbook", access: "write" },
  documents: ["README.md", "docs/guide.md", "docs/deep/notes.md", "docs2/other.md"],
  folders: ["empty", "docs/new"],
  otherFiles: { docs: 2, "docs/deep": 1, docs2: 5 },
  complete: true,
};

describe("the tree after an action", () => {
  it("has a renamed folder with everything in it, and leaves similar names alone", () => {
    const after = treeAfter(tree, { from: "docs", to: "manual", isFolder: true });
    expect(after.documents).toEqual([
      "README.md", "manual/guide.md", "manual/deep/notes.md", "docs2/other.md",
    ]);
    expect(after.folders).toEqual(["empty", "manual/new"]);
    expect(after.otherFiles).toEqual({ manual: 2, "manual/deep": 1, docs2: 5 });
  });

  it("has a moved document, and not a deleted one", () => {
    const moved = treeAfter(tree, { from: "README.md", to: "docs/README.md", isFolder: false });
    expect(moved.documents[0]).toBe("docs/README.md");
    const deleted = treeAfter(tree, { from: "README.md", to: null, isFolder: false });
    expect(deleted.documents).toEqual(tree.documents.slice(1));
  });

  it("has a new folder, and not a deleted one", () => {
    const made = treeAfter(tree, { from: null, to: "plans", isFolder: true });
    expect(made.folders).toEqual(["empty", "docs/new", "plans"]);
    const deleted = treeAfter(tree, { from: "empty", to: null, isFolder: true });
    expect(deleted.folders).toEqual(["docs/new"]);
  });

  it("says where the open document is", () => {
    expect(pathAfter("docs/deep/notes.md", "docs", "manual")).toBe("manual/deep/notes.md");
    expect(pathAfter("docs2/other.md", "docs", "manual")).toBe("docs2/other.md");
  });
});

describe("what is in a folder", () => {
  it("is counted at any depth", () => {
    expect(contentsOf(tree, "docs")).toEqual({ documents: 2, folders: 2, others: 3 });
    expect(contentsOf(tree, "empty")).toEqual({ documents: 0, folders: 0, others: 0 });
    expect(contentsOf(tree, "gone")).toBeNull();
  });
});

describe("the name of a folder", () => {
  it.each(["Plans 2027", "日本語", "v1..v2"])("can be %s", (name) => {
    expect(folderNameProblem(name, "", ["docs"])).toBeNull();
  });
  it.each([
    ["", /Give the folder a name/],
    [".git", /cannot start with a dot/],
    ["..", /cannot start with a dot/],
    ["a/b", /cannot contain/],
    ["DOCS", /already in this folder/],
  ])("cannot be %j", (name, expected) => {
    expect(folderNameProblem(name, "", ["docs"])).toMatch(expected);
  });
});
