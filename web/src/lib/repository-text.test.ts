import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "./api";
import { planMove } from "./move-links";
import { RepositoryText, storeNewTexts } from "./repository-text";
import { versionOf } from "./text";

const bytes = (text: string) => new TextEncoder().encode(text);
let files: Map<string, { path: string; content: Uint8Array<ArrayBuffer> }>;
async function setFiles(contents: Record<string, string | Uint8Array<ArrayBuffer>>, mode = "100644") {
  files = new Map();
  const tree = [];
  for (const [path, given] of Object.entries(contents)) {
    const content = typeof given === "string" ? bytes(given) : given;
    const sha = await versionOf(content);
    files.set(sha, { path, content });
    tree.push({ path, mode, type: "blob" as const, sha, size: content.length });
  }
  vi.spyOn(api, "getFiles").mockResolvedValue({ sha: "1", tree, truncated: false });
}
const progress = vi.fn();

const { readTexts } = api;

beforeEach(() => {
  progress.mockReset();
  vi.spyOn(api, "readTexts").mockImplementation((_, versions) =>
    Promise.resolve(versions.map((v) => new TextDecoder().decode(files.get(v)!.content))),
  );
  vi.spyOn(api, "getVersion").mockImplementation((_, v) => Promise.resolve(files.get(v)!.content));
  vi.spyOn(api, "storeTexts").mockResolvedValue(undefined);
});

describe("reading every document", () => {
  it("works with 2,000, in few requests, and reads only what changed the next time", async () => {
    const many = Object.fromEntries(
      Array.from({ length: 2000 }, (_, i) => [`docs/${i}.md`, `Number ${i}\n\n[x](/docs/0.md)\n`.repeat(20)]),
    );
    await setFiles(many);
    const repository = new RepositoryText("team/handbook");
    const reading = (await repository.read(progress))!;
    expect(reading.documents).toHaveLength(2000);
    expect(api.readTexts).toHaveBeenCalledTimes(20);
    expect(progress).toHaveBeenLastCalledWith(2000, 2000);
    const { changed, left } = planMove(reading, { from: "docs/0.md", to: "0.md" }, "team/handbook");
    expect(changed).toHaveLength(2000);
    expect(left).toEqual([]);

    await storeNewTexts("team/handbook", changed);
    const sent = vi.mocked(api.storeTexts).mock.calls.map(([, texts]) => texts);
    expect(sent.flat()).toHaveLength(2000);
    for (const texts of sent) expect(texts.length).toBeLessThanOrEqual(100);

    await setFiles({ ...many, "docs/5.md": "New" });
    await repository.read(progress);
    expect(api.readTexts).toHaveBeenCalledTimes(21);
  }, 20_000);

  it("keeps the exact text when GitHub gives another one", async () => {
    const text = "\uFEFF[x](a.md)\r\n";
    await setFiles({ "b.md": text });
    vi.mocked(api.readTexts).mockResolvedValue(["[x](a.md)\n"]);
    const reading = await new RepositoryText("team/handbook").read(progress);
    expect(reading!.documents[0]).toMatchObject({ text, editable: true });
  });

  it("does not change a document that is not UTF-8", async () => {
    await setFiles({ "b.md": new Uint8Array([0xe9, ...bytes(" [x](a.md)")]) });
    const reading = await new RepositoryText("team/handbook").read(progress);
    expect(reading!.documents[0]).toMatchObject({ editable: false });
    expect(reading!.documents[0]!.addresses).toHaveLength(1);
  });

  it("leaves out hidden documents and symbolic links, but knows their paths", async () => {
    await setFiles({ ".github/a.md": "x", "pic.png": "y" });
    const reading = await new RepositoryText("team/handbook").read(progress);
    expect(reading!.documents).toEqual([]);
    expect([...reading!.paths]).toEqual(["", ".github/a.md", "pic.png"]);
    await setFiles({ "a.md": "b.md" }, "120000");
    expect((await new RepositoryText("team/handbook").read(progress))!.documents).toEqual([]);
  });

  it("does not guess in a repository that is too large to list", async () => {
    vi.spyOn(api, "getFiles").mockResolvedValue({ sha: "1", tree: [], truncated: true });
    expect(await new RepositoryText("team/handbook").read(progress)).toBeNull();
  });
});

describe("GitHub's answer with the texts", () => {
  const answer = (body: unknown) => {
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json(body)));
    return readTexts("team/handbook", ["a", "b"]);
  };
  it("is read in order, and its problems are noticed", async () => {
    expect(await answer({ data: { repository: { t1: null, t0: { text: "A" } } } })).toEqual(["A", null]);
    await expect(answer({ errors: [{ type: "RATE_LIMITED" }] })).rejects.toThrow("slow down");
    await expect(answer({ data: { repository: { t0: { text: "A" } } }, errors: [{}] })).rejects.toThrow("not responding");
    await expect(answer({ data: { repository: null } })).rejects.toThrow("not responding");
  });
});
