import { describe, expect, it } from "vitest";
import { parseRoute, routeTo } from "./route";

describe("the address of a place in the app", () => {
  it.each([
    ["team/handbook", "", ""],
    ["team/handbook", "docs/guide.md", ""],
    ["team/handbook", "docs/50% off? #1/Café.md", "a heading#2"],
  ])("leads back to %s %s %s", (repository, path, anchor) => {
    expect(parseRoute(routeTo(repository, path, anchor))).toEqual({
      repository,
      path: path || null,
      anchor: anchor || null,
    });
  });

  it.each(["", "#", "#/", "#/team", "#//name", "#section", "#/team/%E0%A4%A"])(
    "is the repository list for %j",
    (hash) => {
      expect(parseRoute(hash).repository).toBeNull();
    },
  );
});
