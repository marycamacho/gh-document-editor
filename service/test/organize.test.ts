import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LinkChanges, ProblemAnswer, PublishAnswer } from "../../shared/api";
import { FakeRepository, NEEDS_APPROVAL, NEEDS_PULL_REQUEST, versionOf } from "./fake-repository";
import { APP_HEADERS, Browser, mockGitHub, tokenAnswer } from "./helpers";

const FILES = {
  "README.md": "Hello\n",
  "docs/guide.md": "Guide\n",
  "docs/deep/notes.md": "Notes\n",
  "docs/picture.png": "PNG",
  "docs/.hidden": "Hidden",
  "empty/.gitkeep": "",
  "plans/goals.md": "Goals\n",
};

let github: FakeRepository;
beforeEach(() => {
  github = new FakeRepository(FILES);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mockGitHub({ tokens: [tokenAnswer(1)], api: (request) => github.answer(request) });
});

async function signedIn(): Promise<Browser> {
  const browser = new Browser();
  await browser.signIn();
  await browser.request("/api/repositories");
  return browser;
}

const address = (route: string, values: Record<string, string>) =>
  `/api/${route}?${new URLSearchParams({ repository: "team/handbook", ...values }).toString()}`;
type Action = (browser: Browser) => Promise<Response>;
const NO_LINKS: LinkChanges = { seen: null, documents: [] };
const postJson = (browser: Browser, path: string, body: unknown) =>
  browser.request(path, { method: "POST", headers: APP_HEADERS, body: JSON.stringify(body) });
const move =
  (path: string, to: string, seen = "Guide\n", links: unknown = NO_LINKS): Action =>
  async (browser) =>
    postJson(browser, address("document/move", { path, to, base: await versionOf(seen) }), links);
const remove =
  (path: string, seen = "Guide\n"): Action =>
  async (browser) =>
    browser.delete(address("document", { path, base: await versionOf(seen) }));
const create =
  (path: string): Action =>
  (browser) =>
    browser.post(address("folder", { path }));
const rename =
  (path: string, to: string, links: unknown = NO_LINKS): Action =>
  (browser) =>
    postJson(browser, address("folder/rename", { path, to }), links);
const removeFolder =
  (path: string): Action =>
  (browser) =>
    browser.delete(address("folder", { path }));

const contents = () =>
  Object.fromEntries(Object.entries(github.files).map(([path, { text }]) => [path, text]));
const errorOf = async (response: Response) => (await response.json<ProblemAnswer>()).error;
/** `FILES` with some taken out and some added. */
function filesWith(without: string[], added: Record<string, string>) {
  const kept = Object.entries(FILES).filter(([path]) => !without.includes(path));
  return { ...Object.fromEntries(kept), ...added };
}
const unchanged = () => {
  expect(contents()).toEqual(FILES);
  expect(github.history).toEqual(["Start"]);
  expect([...github.branches.keys()]).toEqual(["main"]);
};
/** Runs `change` once, just after the action has made its commit. */
function meanwhile(change: () => void) {
  let happened = false;
  github.intercept = async (call, ordinary) => {
    const answer = await ordinary();
    if (!happened && call.endsWith("/git/commits")) {
      happened = true;
      change();
    }
    return answer;
  };
}

const RENAMED_FOLDER = filesWith(
  ["docs/guide.md", "docs/deep/notes.md", "docs/picture.png", "docs/.hidden"],
  {
    "manual/guide.md": "Guide\n",
    "manual/deep/notes.md": "Notes\n",
    "manual/picture.png": "PNG",
    "manual/.hidden": "Hidden",
  },
);
const ACTIONS: [string, Action, string, Record<string, string>][] = [
  [
    "renaming a document",
    move("docs/guide.md", "docs/manual.md"),
    "Docs: rename docs/guide.md to docs/manual.md",
    filesWith(["docs/guide.md"], { "docs/manual.md": "Guide\n" }),
  ],
  [
    "moving a document",
    move("docs/guide.md", "plans/guide.md"),
    "Docs: move docs/guide.md to plans/guide.md",
    filesWith(["docs/guide.md"], { "plans/guide.md": "Guide\n" }),
  ],
  [
    "deleting a document",
    remove("docs/guide.md"),
    "Docs: delete docs/guide.md",
    filesWith(["docs/guide.md"], {}),
  ],
  [
    "creating a folder",
    create("docs/new"),
    "Docs: create folder docs/new",
    filesWith([], { "docs/new/.gitkeep": "" }),
  ],
  ["renaming a folder", rename("docs", "manual"), "Docs: rename folder docs to manual", RENAMED_FOLDER],
  [
    "renaming a folder inside another",
    rename("docs/deep", "docs/deeper"),
    "Docs: rename folder docs/deep to docs/deeper",
    filesWith(["docs/deep/notes.md"], { "docs/deeper/notes.md": "Notes\n" }),
  ],
  [
    "deleting a folder",
    removeFolder("empty"),
    "Docs: delete folder empty",
    filesWith(["empty/.gitkeep"], {}),
  ],
];

describe.each(ACTIONS)("%s", (_, act, message, after) => {
  it("is one change", async () => {
    const response = await act(await signedIn());
    expect(response.ok).toBe(true);
    expect(github.history).toEqual(["Start", message]);
    expect(contents()).toEqual(after);
  });

  it("goes through a pull request where one is required", async () => {
    github.rules = [NEEDS_PULL_REQUEST];
    const response = await act(await signedIn());
    expect(response.ok).toBe(true);
    expect(github.pulls).toEqual([expect.objectContaining({ title: message, merged: true })]);
    expect(github.history).toEqual(["Start", message]);
    expect(contents()).toEqual(after);
    expect([...github.branches.keys()]).toEqual(["main"]);
  });

  it.each([
    ["directly", []],
    ["through a pull request", [NEEDS_PULL_REQUEST]],
  ])("keeps what someone else publishes at the same moment, %s", async (_, rules) => {
    github.rules = rules;
    const browser = await signedIn();
    meanwhile(() => github.commit({ "README.md": "Theirs\n" }));
    expect((await act(browser)).ok).toBe(true);
    expect(github.history).toEqual(["Start", "Someone else", message]);
    expect(contents()).toEqual({ ...after, "README.md": "Theirs\n" });
  });

  it("needs sign-in", async () => {
    expect((await act(new Browser())).status).toBe(401);
    unchanged();
  });

  it.each<[string, () => void, string]>([
    ["has read access", () => (github.push = false), "access"],
    ["is left out by protection", () => (github.viewerCanPush = false), "access"],
    ["opened an archived repository", () => (github.archived = true), "archived"],
  ])("is refused for a person who %s", async (_, limit, cause) => {
    limit();
    const fromTheStart = await act(await signedIn());
    const answer = await fromTheStart.json<ProblemAnswer>();
    expect(answer).toMatchObject({ error: "publish_refused", refusal: { cause } });
    unchanged();
  });

  it("is refused with the reason when the rules or access changed", async () => {
    const browser = await signedIn();
    github.rules = [NEEDS_APPROVAL];
    const answer = await (await act(browser)).json<ProblemAnswer>();
    expect(answer).toMatchObject({ error: "publish_refused", refusal: { cause: "rules" } });
    github.rules = [];
    github.push = false;
    expect(await errorOf(await act(browser))).toBe("publish_refused");
    unchanged();
  });

  it("is blocked when another site asks for it", async () => {
    const browser = await signedIn();
    const request = browser.request.bind(browser);
    vi.spyOn(browser, "request").mockImplementation((path, init) =>
      request(path, { ...init, headers: { Origin: "https://elsewhere.test" } }),
    );
    expect((await act(browser)).status).toBe(403);
    unchanged();
  });
});

describe("paths that are not allowed", () => {
  it.each<[string, Action]>([
    ["a document moved from a hidden folder", move(".github/x.md", "docs/x.md")],
    ["a document moved to a hidden folder", move("docs/guide.md", ".github/guide.md")],
    ["a document moved out of the repository", move("docs/guide.md", "../guide.md")],
    ["a document that stops being one", move("docs/guide.md", "docs/guide.sh")],
    ["a file that is not a document, moved", move("docs/picture.png", "docs/picture.md")],
    ["a document moved to where it is", move("docs/guide.md", "docs/guide.md")],
    ["a file that is not a document, deleted", remove("docs/picture.png")],
    ["a hidden document deleted", remove("docs/.x.md")],
    ["a hidden folder created", create("docs/.new")],
    ["a folder created outside", create("docs/../../new")],
    ["a folder without a name", create("")],
    ["a hidden folder renamed", rename(".github", "github")],
    ["a folder renamed to a hidden one", rename("docs", ".docs")],
    ["a folder moved into another", rename("docs", "plans/docs")],
    ["a folder renamed to what it is", rename("docs", "docs")],
    ["the top level renamed", rename("", "docs")],
    ["a hidden folder deleted", removeFolder("docs/.x")],
    ["the top level deleted", removeFolder("")],
  ])("refuses %s", async (_, act) => {
    const response = await act(await signedIn());
    expect(await errorOf(response)).toBe("path_not_allowed");
    unchanged();
  });

  it("refuses a version that is not one", async () => {
    const browser = await signedIn();
    const values = { path: "docs/guide.md", to: "docs/b.md", base: "main" };
    for (const response of [
      await browser.post(address("document/move", values)),
      await browser.delete(address("document", values)),
      await browser.delete(address("document", { path: "docs/guide.md" })),
    ]) {
      expect(await errorOf(response)).toBe("path_not_allowed");
    }
    unchanged();
  });
});

describe("names that are in use", () => {
  it.each<[string, Action, string]>([
    ["a document", move("docs/guide.md", "plans/Goals.md"), "name_taken"],
    ["a new folder", create("Docs"), "folder_name_taken"],
    ["a new folder, by a file", create("docs/picture.png"), "folder_name_taken"],
    ["a renamed folder", rename("docs", "PLANS"), "folder_name_taken"],
  ])("are not accepted for %s", async (_, act, expected) => {
    const response = await act(await signedIn());
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toBe(expected);
    unchanged();
  });

  it("can change only in their capital letters", async () => {
    const browser = await signedIn();
    expect((await move("docs/guide.md", "docs/Guide.md")(browser)).ok).toBe(true);
    expect((await rename("plans", "Plans")(browser)).ok).toBe(true);
    expect(contents()).toEqual(
      filesWith(["docs/guide.md", "plans/goals.md"], {
        "docs/Guide.md": "Guide\n",
        "Plans/goals.md": "Goals\n",
      }),
    );
  });
});

describe("when the repository changed since the person looked", () => {
  it("moves the newest version of a document, and says which one", async () => {
    const browser = await signedIn();
    github.commit({ "docs/guide.md": "Theirs\n" });
    const response = await move("docs/guide.md", "plans/guide.md")(browser);
    expect(await response.json()).toEqual({
      version: await versionOf("Theirs\n"),
    } satisfies PublishAnswer);
    expect(github.files["plans/guide.md"]!.text).toBe("Theirs\n");
  });

  it("does not delete a version the person has not seen", async () => {
    const browser = await signedIn();
    meanwhile(() => github.commit({ "docs/guide.md": "Theirs\n" }));
    const response = await remove("docs/guide.md")(browser);
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toBe("document_changed_not_deleted");
    expect(github.files["docs/guide.md"]!.text).toBe("Theirs\n");
  });

  it("takes along what someone else added to a renamed folder", async () => {
    const browser = await signedIn();
    meanwhile(() => github.commit({ "docs/new.md": "Theirs\n", "docs/guide.md": "Newer\n" }));
    expect((await rename("docs", "manual")(browser)).ok).toBe(true);
    expect(contents()).toEqual({
      ...RENAMED_FOLDER,
      "manual/new.md": "Theirs\n",
      "manual/guide.md": "Newer\n",
    });
  });

  it("does not delete a folder that someone else just added to", async () => {
    const browser = await signedIn();
    meanwhile(() => github.commit({ "empty/new.md": "Theirs\n" }));
    expect(await errorOf(await removeFolder("empty")(browser))).toBe("folder_not_empty");
    expect(github.files["empty/new.md"]!.text).toBe("Theirs\n");
  });

  it("does not use a name that someone else just took", async () => {
    const browser = await signedIn();
    meanwhile(() => github.commit({ "plans/guide.md": "Theirs\n" }));
    const response = await move("docs/guide.md", "plans/guide.md")(browser);
    expect(await errorOf(response)).toBe("name_taken");
    expect(github.files["plans/guide.md"]!.text).toBe("Theirs\n");
    expect(github.files["docs/guide.md"]!.text).toBe("Guide\n");
  });

  it.each<[string, Action, string]>([
    ["a document to move", move("docs/gone.md", "docs/b.md"), "document_not_found"],
    ["a document to delete", remove("docs/gone.md"), "document_not_found"],
    ["the folder to move to", move("docs/guide.md", "gone/guide.md"), "folder_not_found"],
    ["a file where the folder was", move("docs/guide.md", "README.md/guide.md"), "folder_not_found"],
    ["the folder to create one in", create("gone/new"), "folder_not_found"],
    ["a folder to rename", rename("gone", "new"), "folder_not_found"],
    ["a file to rename as a folder", rename("README.md", "new"), "folder_not_found"],
    ["a folder to delete", removeFolder("gone"), "folder_not_found"],
  ])("says that %s is not there", async (_, act, expected) => {
    expect(await errorOf(await act(await signedIn()))).toBe(expected);
    unchanged();
  });
});

describe("links that change with a move", () => {
  const store = (browser: Browser, ...texts: string[]) =>
    postJson(browser, address("documents/store", {}), { texts });
  const head = () => github.branches.get("main")!;
  const changed = async (path: string, text: string, executable = false) => ({
    path,
    version: await versionOf(text),
    executable,
  });
  const README = "Hello [new](plans/guide.md)\n";
  const GUIDE = "Guide, with a new link\n";

  it.each([
    ["directly", []],
    ["through a pull request", [NEEDS_PULL_REQUEST]],
  ])("are published with it as one change, %s", async (_, rules) => {
    github.rules = rules;
    const browser = await signedIn();
    expect((await store(browser, README, GUIDE)).status).toBe(204);
    unchanged();
    const documents = [await changed("README.md", README, true), await changed("plans/guide.md", GUIDE)];
    const response = await move("docs/guide.md", "plans/guide.md", "Guide\n", {
      seen: head(),
      documents,
    })(browser);
    expect(await response.json()).toEqual({ version: await versionOf(GUIDE) });
    expect(github.history).toEqual(["Start", "Docs: move docs/guide.md to plans/guide.md"]);
    expect(contents()).toEqual(
      filesWith(["docs/guide.md"], { "README.md": README, "plans/guide.md": GUIDE }),
    );
    expect(github.files["README.md"]!.mode).toBe(0o100755);
  });

  it.each([
    ["at the top level", "docs", "manual", "manual/guide.md"],
    ["inside another", "docs/deep", "docs/low", "docs/low/notes.md"],
  ])("are published with a renamed folder %s", async (_, from, to, inside) => {
    const browser = await signedIn();
    await store(browser, README, GUIDE);
    const documents = [await changed("README.md", README), await changed(inside, GUIDE)];
    expect((await rename(from, to, { seen: head(), documents })(browser)).status).toBe(204);
    expect(github.history).toEqual(["Start", `Docs: rename folder ${from} to ${to}`]);
    const moved = Object.entries(FILES).map(([p, t]) => [p.startsWith(`${from}/`) ? to + p.slice(from.length) : p, t]);
    expect(contents()).toEqual({ ...Object.fromEntries(moved), "README.md": README, [inside]: GUIDE });
  });

  it.each<[string, (links: unknown) => Action]>([
    ["a document moves", (links) => move("docs/guide.md", "plans/guide.md", "Guide\n", links)],
    ["a folder is renamed", (links) => rename("docs", "manual", links)],
  ])("do not replace what someone else saved meanwhile when %s", async (_, act) => {
    const browser = await signedIn();
    await store(browser, README);
    const links = { seen: head(), documents: [await changed("README.md", README)] };
    meanwhile(() => github.commit({ "README.md": "Theirs\n" }));
    // The first time it is noticed at the last step, and the second time at the start.
    for (let i = 0; i < 2; i++) {
      const response = await act(links)(browser);
      expect(response.status).toBe(409);
      expect(await errorOf(response)).toBe("repository_changed");
    }
    expect(contents()).toEqual(filesWith([], { "README.md": "Theirs\n" }));
  });

  it("are not published twice when the first answer never arrived", async () => {
    const browser = await signedIn();
    await store(browser, GUIDE);
    const links = { seen: head(), documents: [await changed("plans/guide.md", GUIDE)] };
    const act = move("docs/guide.md", "plans/guide.md", "Guide\n", links);
    github.intercept = async (call, ordinary) => {
      const answer = await ordinary();
      return call.startsWith("PATCH") ? { networkError: true } : answer;
    };
    expect((await act(browser)).status).toBe(503);
    github.intercept = (_, ordinary) => ordinary();
    expect(await (await act(browser)).json()).toEqual({ version: await versionOf(GUIDE) });
    expect(github.history).toHaveLength(2);
  });

  const version = "a".repeat(40);
  const good = { path: "README.md", version, executable: false };
  it.each<[string, unknown]>([
    ["nothing", undefined],
    ["something else", []],
    ["documents without a state", { seen: null, documents: [good] }],
    ["a state that is not one", { seen: "main", documents: [] }],
    ["a hidden document", { seen: version, documents: [{ ...good, path: ".github/x.md" }] }],
    ["a path outside", { seen: version, documents: [{ ...good, path: "../x.md" }] }],
    ["a file that is not a document", { seen: version, documents: [{ ...good, path: "run.sh" }] }],
    ["a version that is not one", { seen: version, documents: [{ ...good, version: "main" }] }],
    ["an unknown permission", { seen: version, documents: [{ ...good, executable: "120000" }] }],
    ["the old path", { seen: version, documents: [{ ...good, path: "docs/guide.md" }] }],
    ["an empty item", { seen: version, documents: [null] }],
  ])("are refused when they are %s", async (_, links) => {
    const browser = await signedIn();
    const body = links === undefined ? "" : links;
    for (const act of [move("docs/guide.md", "plans/guide.md", "Guide\n", body), rename("docs", "manual", body)]) {
      expect(await errorOf(await act(browser))).toBe("path_not_allowed");
    }
    unchanged();
  });

  it.each([[{}], [{ texts: [] }], [{ texts: [1] }], [{ texts: Array(101).fill("") }]])(
    "are not stored from %j",
    async (body) => {
      const response = await postJson(await signedIn(), address("documents/store", {}), body);
      expect(await errorOf(response)).toBe("text_not_readable");
    },
  );

  it("are not stored for another site, without sign-in, or in a repository not in the list", async () => {
    expect((await store(new Browser(), "x")).status).toBe(401);
    const browser = await signedIn();
    const elsewhere = { method: "POST", headers: { Origin: "https://elsewhere.test" }, body: "{}" };
    expect((await browser.request(address("documents/store", {}), elsewhere)).status).toBe(403);
    const other = "/api/documents/store?repository=team/other";
    expect(await errorOf(await postJson(browser, other, { texts: ["x"] }))).toBe("repository_not_found");
  });

  it("say why when the person can no longer change the repository", async () => {
    const browser = await signedIn();
    github.push = false;
    const answer = await (await store(browser, "x")).json<ProblemAnswer>();
    expect(answer).toMatchObject({ error: "publish_refused", refusal: { cause: "access" } });
  });
});

describe("the title of a pull request", () => {
  beforeEach(() => {
    github.rules = [NEEDS_PULL_REQUEST];
  });
  /** Moves guide.md into a folder, and gives the one title and the one new commit message. */
  async function moveInto(folder: string) {
    github = new FakeRepository({ "guide.md": "Guide\n", [`${folder}/other.md`]: "" });
    github.rules = [NEEDS_PULL_REQUEST];
    const response = await move("guide.md", `${folder}/guide.md`)(await signedIn());
    expect(response.status).toBe(200);
    expect(github.files[`${folder}/guide.md`]!.text).toBe("Guide\n");
    expect(github.pulls).toEqual([expect.objectContaining({ merged: true })]);
    expect(github.history).toHaveLength(2);
    return { title: github.pulls[0]!.title, message: github.history[1]! };
  }
  const messageFor = (folder: string) => `Docs: move guide.md to ${folder}/guide.md`;
  /** A folder name that makes the message this long. */
  const folderFor = (length: number) => "x".repeat(length - messageFor("").length);

  it("is the whole message when GitHub accepts it", async () => {
    const message = messageFor(folderFor(256));
    expect(message).toHaveLength(256);
    expect(await moveInto(folderFor(256))).toEqual({ title: message, message });
  });

  it("is shortened when it is too long, and the commit keeps both full paths", async () => {
    const message = messageFor(folderFor(257));
    const moved = await moveInto(folderFor(257));
    expect(moved.message).toBe(message);
    expect(moved.title).toBe(`${message.slice(0, 255)}…`);
  });

  it("keeps the full paths when the repository only allows rebasing", async () => {
    const folder = folderFor(300);
    github = new FakeRepository({ "guide.md": "Guide\n", [`${folder}/other.md`]: "" });
    github.rules = [NEEDS_PULL_REQUEST];
    github.settings = { squashMergeAllowed: false, rebaseMergeAllowed: true, mergeCommitAllowed: false };
    expect((await move("guide.md", `${folder}/guide.md`)(await signedIn())).status).toBe(200);
    expect(github.mergeMethod).toBe("rebase");
    expect(github.history[1]).toBe(messageFor(folder));
  });

  // Each start puts the limit at a different place in the character.
  const places = ["\u{1F600}", "👩‍👩‍👧", "e\u0301"].flatMap((character) =>
    Array.from({ length: character.length }, (_, start) => [character, start] as const),
  );
  it.each(places)("does not cut %s in half, after %i letters", async (character, start) => {
    const { title, message } = await moveInto("x".repeat(start) + character.repeat(200));
    expect(title.length).toBeLessThanOrEqual(256);
    expect(title.endsWith(`${character}…`)).toBe(true);
    expect(message.startsWith(title.slice(0, -1))).toBe(true);
  });
});

describe("details", () => {
  it.each(["docs", "docs/deep"])("does not delete %s, which has something in it", async (path) => {
    expect(await errorOf(await removeFolder(path)(await signedIn()))).toBe("folder_not_empty");
    unchanged();
  });

  it("does not delete a folder that holds only a file the app does not show", async () => {
    github = new FakeRepository({ "README.md": "", "images/a.png": "PNG" });
    const response = await removeFolder("images")(await signedIn());
    expect(await errorOf(response)).toBe("folder_not_empty");
  });

  it("keeps files' permission to run", async () => {
    github.files["docs/guide.md"]!.mode = 0o100755;
    const browser = await signedIn();
    await move("docs/guide.md", "plans/guide.md")(browser);
    await rename("plans", "ideas")(browser);
    expect(github.files["ideas/guide.md"]!.mode).toBe(0o100755);
    // At the top level, every other file goes through the same step.
    expect(github.files["README.md"]!.mode ?? 0o100644).toBe(0o100644);
  });

  it("does not move a document twice when the first answer never arrived", async () => {
    const browser = await signedIn();
    github.intercept = async (call, ordinary) => {
      const answer = await ordinary();
      return call.startsWith("PATCH") ? { networkError: true } : answer;
    };
    const act = move("docs/guide.md", "plans/guide.md");
    expect((await act(browser)).status).toBe(503);
    github.intercept = (_, ordinary) => ordinary();
    expect((await act(browser)).status).toBe(200);
    expect(github.history).toHaveLength(2);
  });

  it("creates a folder in a repository with nothing in it yet", async () => {
    github = new FakeRepository(null);
    expect((await create("docs")(await signedIn())).status).toBe(204);
    expect(contents()).toEqual({ "docs/.gitkeep": "" });
  });
});
