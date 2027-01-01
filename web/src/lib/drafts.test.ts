import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Draft, Drafts, NotSaved } from "./drafts";

const draft = (path: string, extra: Partial<Draft> = {}): Draft => ({
  repository: "team/handbook",
  path,
  base: null,
  text: "Mine\n",
  lineEnd: "\n",
  mark: false,
  savedAt: 1,
  editor: "a",
  ...extra,
});

beforeEach(() => localStorage.clear());

describe("unpublished text", () => {
  it("is there after the app is closed and opened again", () => {
    new Drafts("ana").save(draft("a.md"));
    expect(new Drafts("ana").get("team/handbook", "a.md")).toEqual(draft("a.md"));
    expect(new Drafts("Ana").all()).toHaveLength(1);
  });

  it("is not shown to someone else on the same device, or deleted by them", () => {
    new Drafts("ana").save(draft("a.md"));
    const other = new Drafts("an");
    expect(other.all()).toEqual([]);
    expect(other.get("team/handbook", "a.md")).toBeNull();
    other.remove("team/handbook", "a.md");
    expect(new Drafts("ana").all()).toHaveLength(1);
  });

  it("is not deleted by an editor in another tab", () => {
    const drafts = new Drafts("ana");
    drafts.save(draft("a.md", { editor: "b" }));
    drafts.remove("team/handbook", "a.md", "a");
    expect(drafts.all()).toHaveLength(1);
    drafts.remove("team/handbook", "a.md", "b");
    expect(drafts.all()).toEqual([]);
  });

  it("is listed without the other things this site keeps", () => {
    localStorage.setItem("wordwell-repository", "team/handbook");
    const drafts = new Drafts("ana");
    drafts.save(draft("b.md"));
    drafts.save(draft("a.md"));
    expect(drafts.all().map((d) => d.path)).toEqual(["a.md", "b.md"]);
  });

  it("says so when the browser will not keep it", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(() => new Drafts("ana").save(draft("a.md"))).toThrow(NotSaved);
  });
});
