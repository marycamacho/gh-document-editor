import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangeAnswer, ProblemAnswer, TreeAnswer } from "../../shared/api";
import { type Answer, APP_HEADERS, Browser, mockGitHub, tokenAnswer } from "./helpers";

const NOT_FOUND: Answer = { json: { message: "Not Found" }, status: 404 };
const TREE = "/repos/team/handbook/git/trees/refs%2Fheads%2Fmain?recursive=1";
const REPOSITORY = "/repos/team/handbook";

/** GitHub with one repository, team/handbook, that Ana can use. Each test changes an answer. */
let github: {
  tree: Answer;
  /** By path in the repository, still encoded as it was sent. */
  files: Record<string, Answer>;
  /** By git's identifier for the content. */
  versions: Record<string, Answer>;
  commits: Answer;
  repository: Answer;
  push: boolean;
  graphql: ((body: string) => Answer) | null;
};
let calls: string[];
let logged: string[];

const file = (path: string, mode = "100644") => ({ path, mode, type: "blob" });
const tree = (...entries: unknown[]): Answer => ({ json: { truncated: false, tree: entries } });

beforeEach(() => {
  github = {
    tree: tree(),
    files: {},
    versions: {},
    commits: { json: [] },
    repository: { json: { default_branch: "main" } },
    push: true,
    graphql: null,
  };
  logged = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push(line));
  ({ apiRequests: calls } = mockGitHub({
    tokens: [tokenAnswer(1)],
    api: async (request) => {
      const url = new URL(request.url);
      const path = url.pathname + url.search;
      if (url.pathname === "/user/installations") {
        const installation = { id: 1, account: { login: "team" }, target_type: "Organization" };
        return { json: { installations: [installation] } };
      }
      if (url.pathname === "/user/installations/1/repositories") {
        const handbook = {
          id: 100,
          name: "handbook",
          owner: { login: "team" },
          default_branch: "main",
          permissions: { push: github.push },
        };
        return { json: { repositories: [handbook] } };
      }
      if (url.pathname.startsWith("/repos/team/handbook/rules/")) return { json: [] };
      if (url.pathname === "/graphql") {
        if (github.graphql) return github.graphql(await request.text());
        return { json: { data: { repository: { ref: { refUpdateRule: null } } } } };
      }
      if (path === TREE) return github.tree;
      if (path === REPOSITORY) return github.repository;
      const contents = /^\/repos\/team\/handbook\/contents\/(.*)$/.exec(url.pathname);
      if (contents) {
        expect(url.searchParams.get("ref")).toBe("refs/heads/main");
        expect(request.headers.get("Accept")).toBe("application/vnd.github.raw+json");
        return github.files[contents[1]!] ?? NOT_FOUND;
      }
      const blob = /^\/repos\/team\/handbook\/git\/blobs\/(.*)$/.exec(url.pathname);
      if (blob) return github.versions[blob[1]!] ?? NOT_FOUND;
      if (url.pathname === "/repos/team/handbook/commits") {
        expect(url.searchParams.get("sha")).toBe("refs/heads/main");
        expect(url.searchParams.get("path")).toBe("docs/a & b.md");
        return github.commits;
      }
      return undefined;
    },
  }));
});

async function signedIn(): Promise<Browser> {
  const browser = new Browser();
  await browser.signIn();
  return browser;
}
const listDocuments = (browser: Browser, repository = "team/handbook") =>
  browser.request(`/api/tree?${new URLSearchParams({ repository }).toString()}`);
const read = (browser: Browser, path: string, repository = "team/handbook") =>
  browser.request(`/api/document?${new URLSearchParams({ repository, path }).toString()}`);
const readVersion = (browser: Browser, version: string, repository = "team/handbook") =>
  browser.request(
    `/api/document/version?${new URLSearchParams({ repository, version }).toString()}`,
  );
const readChange = (browser: Browser, path: string, repository = "team/handbook") =>
  browser.request(`/api/document/change?${new URLSearchParams({ repository, path }).toString()}`);
const problemIn = async (response: Response) => (await response.json<ProblemAnswer>()).error;

describe("the list of documents", () => {
  it("has the markdown documents and the folders made with the app, and nothing else", async () => {
    github.tree = tree(
      { path: "docs", mode: "040000", type: "tree" },
      file("README.md"),
      file("docs/guide.md"),
      file("docs/notes..md"),
      file("docs/picture.png"),
      file("src/main.ts"),
      file("plans/.gitkeep"),
      file(".gitkeep"),
      file(".github/notes.md"),
      file("docs/.hidden.md"),
      file(".cache/inner/.gitkeep"),
      file("linked.md", "120000"),
      { path: "module.md", mode: "160000", type: "commit" },
    );
    const response = await listDocuments(await signedIn());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      repository: { owner: "team", name: "handbook", access: "write" },
      documents: ["README.md", "docs/guide.md", "docs/notes..md"],
      folders: ["plans"],
      otherFiles: { docs: 2 },
      complete: true,
    } satisfies TreeAnswer);
  });

  it("counts the files that are not shown, in the closest folder that is", async () => {
    github.tree = tree(
      file("a/b/guide.md"),
      file("a/b/picture.png"),
      file("a/b/images/deep/one.png"),
      file("a/linked", "120000"),
      { path: "a/module", mode: "160000", type: "commit" },
      file("empty/.gitkeep"),
      file("src/main.ts"),
    );
    const response = await listDocuments(await signedIn());
    expect((await response.json<TreeAnswer>()).otherFiles).toEqual({ "a/b": 2, a: 2 });
  });

  it("has every ending GitHub treats as markdown, in any letter case", async () => {
    const documents = ["Guide.MD", "notes.markdown", "a/b.mkdn", "c.mdown", "d.mkd", "e.mdwn"];
    github.tree = tree(...documents.map((path) => file(path)), file("notes.txt"), file("notes.md.txt"));
    const response = await listDocuments(await signedIn());
    expect((await response.json<TreeAnswer>()).documents).toEqual(documents);
  });

  it("says when the person can only read the repository", async () => {
    github.push = false;
    const response = await listDocuments(await signedIn());
    expect((await response.json<TreeAnswer>()).repository.access).toBe("read");
  });

  it("says when GitHub could not list everything", async () => {
    github.tree = { json: { truncated: true, tree: [file("README.md")] } };
    const response = await listDocuments(await signedIn());
    expect(await response.json()).toMatchObject({ documents: ["README.md"], complete: false });
  });

  it("is empty for a repository with nothing in it yet", async () => {
    github.tree = { json: { message: "Git Repository is empty." }, status: 409 };
    const response = await listDocuments(await signedIn());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ documents: [], folders: [], complete: true });
    expect(logged).toEqual([]);
  });
});

describe("reading a document", () => {
  it("passes on exactly what is stored, whatever its size", async () => {
    const text = "# Café\r\n\r\n  <script>alert(1)</script>\n" + "word ".repeat(300_000);
    github.files["docs/guide.md"] = { raw: text };
    const response = await read(await signedIn(), "docs/guide.md");
    expect(response.status).toBe(200);
    // Never as HTML: opening the address directly must not run anything in it.
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await response.text()).toBe(text);
  });

  it("finds names with spaces and special characters", async () => {
    github.files["50%25%20off%3F/a%20%23b.md"] = { raw: "found" };
    const response = await read(await signedIn(), "50% off?/a #b.md");
    expect(await response.text()).toBe("found");
  });

  it("opens a name with another markdown ending", async () => {
    github.files["Guide.MD"] = { raw: "found" };
    const response = await read(await signedIn(), "Guide.MD");
    expect(await response.text()).toBe("found");
  });

  it("opens a name with two dots in it", async () => {
    github.files["a..b/notes..md"] = { raw: "found" };
    const response = await read(await signedIn(), "a..b/notes..md");
    expect(await response.text()).toBe("found");
  });

  it.each([
    "",
    "..",
    "../README.md",
    "docs/..md",
    "docs/../README.md",
    "a/../b.markdown",
    ".hidden.markdown",
    "notes.md.txt",
    "docs/picture.png",
    "docs",
    "/README.md",
    "docs//guide.md",
    "../other/README.md",
    "docs/../../other/contents/README.md",
    "docs/./guide.md",
    ".github/notes.md",
    "docs/.hidden.md",
    "docs/.md",
    "docs/guide.md/",
    "docs/guide.md?ref=secret",
  ])("refuses the path %j without asking GitHub", async (path) => {
    const browser = await signedIn();
    await browser.request("/api/repositories");
    const before = calls.length;
    const response = await read(browser, path);
    expect(response.status).toBe(400);
    expect(await problemIn(response)).toBe("path_not_allowed");
    expect(calls.length).toBe(before);
  });

  it("says so when the document is gone but the repository is not", async () => {
    const response = await read(await signedIn(), "old.md");
    expect(response.status).toBe(404);
    expect(await problemIn(response)).toBe("document_not_found");
    expect(logged).toEqual([]);
  });

  it("does not show the contents of a folder whose name ends in .md", async () => {
    github.files["notes.md"] = { json: [{ name: "secret.txt" }] };
    const response = await read(await signedIn(), "notes.md");
    expect(await problemIn(response)).toBe("document_not_found");
  });
});

describe("an earlier version of a document", () => {
  const VERSION = "a".repeat(40);

  it("is passed on exactly as it was, and never as HTML", async () => {
    github.versions[VERSION] = { text: "One\r\n<script>\n" };
    const response = await readVersion(await signedIn(), VERSION);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(await response.text()).toBe("One\r\n<script>\n");
  });

  it("is reported as missing when GitHub does not have it", async () => {
    const response = await readVersion(await signedIn(), VERSION);
    expect(await problemIn(response)).toBe("document_not_found");
  });

  it.each(["", "main", "../trees/main", "A".repeat(40), "a".repeat(41)])(
    "refuses the version %j without asking GitHub",
    async (version) => {
      const browser = await signedIn();
      await browser.request("/api/repositories");
      const before = calls.length;
      expect(await problemIn(await readVersion(browser, version))).toBe("document_not_found");
      expect(calls.length).toBe(before);
    },
  );
});

describe("the last change to a document", () => {
  const PATH = "docs/a & b.md";
  const commit = (id: number | null, name = "Ana"): Answer => ({
    json: [
      {
        commit: { author: { name }, committer: { date: "2027-03-03T10:00:00Z" } },
        author: id === null ? null : { id, login: "ana" },
      },
    ],
  });
  const change = async () =>
    (await readChange(await signedIn(), PATH)).json<ChangeAnswer>();

  it("says who made it and when", async () => {
    github.commits = commit(8);
    expect(await change()).toEqual({ name: "Ana", you: false, at: "2027-03-03T10:00:00Z" });
  });

  it("says when it was the person who asks", async () => {
    github.commits = commit(7);
    expect(await change()).toMatchObject({ you: true });
  });

  it("works for a change that has no GitHub account or name", async () => {
    github.commits = commit(null, "");
    expect(await change()).toMatchObject({ name: null, you: false });
  });

  it("says when there is none, and refuses other files", async () => {
    const browser = await signedIn();
    expect(await problemIn(await readChange(browser, PATH))).toBe("document_not_found");
    expect(await problemIn(await readChange(browser, ".env"))).toBe("path_not_allowed");
  });
});

describe.each([
  ["the list of documents", (browser: Browser) => listDocuments(browser)],
  ["reading a document", (browser: Browser) => read(browser, "README.md")],
])("%s", (_, ask) => {
  beforeEach(() => {
    github.tree = NOT_FOUND;
  });

  it("needs sign-in", async () => {
    expect((await ask(new Browser())).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("says when access to the repository is gone, and takes it off the list", async () => {
    const browser = await signedIn();
    await browser.request("/api/repositories");
    github.repository = NOT_FOUND;
    expect(await problemIn(await ask(browser))).toBe("repository_not_found");

    const list = await browser.request("/api/repositories");
    expect(await list.json()).toMatchObject({ repositories: [] });
    // Now refused without asking GitHub.
    const before = calls.length;
    expect(await problemIn(await ask(browser))).toBe("repository_not_found");
    expect(calls.length).toBe(before);
  });

  it("asks for a Refresh when the default branch has changed", async () => {
    github.repository = { json: { default_branch: "trunk" } };
    expect(await problemIn(await ask(await signedIn()))).toBe("repository_not_checked");
  });

  it("asks the person to wait when GitHub asks us to slow down", async () => {
    const slow: Answer = { json: { message: "rate limit" }, status: 429 };
    github.tree = slow;
    github.files["README.md"] = slow;
    const response = await ask(await signedIn());
    expect(response.status).toBe(429);
    expect(await problemIn(response)).toBe("github_rate_limited");
  });

  it("never writes the repository or path to the logs", async () => {
    const broken: Answer = { html: "down", status: 502 };
    github.tree = broken;
    github.files["README.md"] = broken;
    expect(await problemIn(await ask(await signedIn()))).toBe("github_unavailable");
    expect(logged).toHaveLength(1);
    expect(logged.join()).not.toMatch(/handbook|README/);
  });
});

it("refuses a repository that is not in the person's list, without asking GitHub", async () => {
  const browser = await signedIn();
  await browser.request("/api/repositories");
  const before = calls.length;
  for (const response of [
    await listDocuments(browser, "team/private"),
    await read(browser, "README.md", "team/private"),
    await readVersion(browser, "a".repeat(40), "team/private"),
    await readChange(browser, "README.md", "team/private"),
  ]) {
    expect(await problemIn(response)).toBe("repository_not_found");
  }
  expect(calls.length).toBe(before);
});

describe("reading every document to find links", () => {
  const FILES = "/api/files?repository=team/handbook";
  const TEXTS = "/api/documents/read?repository=team/handbook";
  const [A, B] = ["a".repeat(40), "b".repeat(40)] as const;
  const ask = (browser: Browser, versions: unknown, path = TEXTS) =>
    browser.request(path, { method: "POST", headers: APP_HEADERS, body: JSON.stringify({ versions }) });
  const errorOf = async (response: Response) => (await response.json<ProblemAnswer>()).error;
  async function signedIn() {
    const browser = new Browser();
    await browser.signIn();
    await browser.request("/api/repositories");
    return browser;
  }

  it("passes on GitHub's list of files, and its texts", async () => {
    github.tree = tree(file("a.md"), file("b.png"));
    const browser = await signedIn();
    const files = await browser.request(FILES);
    expect(files.headers.get("Content-Type")).toContain("application/json");
    expect(files.headers.get("Cache-Control")).toBe("no-store");
    expect(await files.json()).toEqual((github.tree as { json: unknown }).json);
    const queries: { query: string; variables: unknown }[] = [];
    const answer = { data: { repository: { t0: { text: "A" }, t1: null } } };
    github.graphql = (body) => {
      queries.push(JSON.parse(body) as (typeof queries)[0]);
      return { json: answer };
    };
    expect(await (await ask(browser, [A, B])).json()).toEqual(answer);
    expect(queries[0]!.variables).toEqual({ owner: "team", name: "handbook" });
    expect(queries[0]!.query).toContain(`t0: object(oid: "${A}")`);
    expect(queries[0]!.query).toContain(`t1: object(oid: "${B}")`);
  });

  it.each([[undefined], [[]], ["x"], [[1]], [["main"]], [[`${A}") { id } x: object(oid: "${B}`]], [Array(101).fill(A)]])(
    "refuses to read %j",
    async (versions) => {
      const browser = await signedIn();
      const before = calls.length;
      expect(await errorOf(await ask(browser, versions))).toBe("document_not_found");
      expect(calls).toHaveLength(before);
    },
  );

  it("needs sign-in, and a repository in the person's list", async () => {
    expect((await new Browser().request(FILES)).status).toBe(401);
    expect((await ask(new Browser(), [A])).status).toBe(401);
    const browser = await signedIn();
    const before = calls.length;
    const other = "repository=team/other";
    expect(await errorOf(await browser.request(`/api/files?${other}`))).toBe("repository_not_found");
    expect(await errorOf(await ask(browser, [A], `/api/documents/read?${other}`))).toBe("repository_not_found");
    expect(calls).toHaveLength(before);
  });

  it("says when GitHub has trouble, or the person lost access", async () => {
    const browser = await signedIn();
    github.tree = { json: {}, status: 502 };
    expect(await errorOf(await browser.request(FILES))).toBe("github_unavailable");
    github.graphql = () => ({ json: {}, status: 429 });
    expect(await errorOf(await ask(browser, [A]))).toBe("github_rate_limited");
    github.tree = NOT_FOUND;
    github.repository = NOT_FOUND;
    expect(await errorOf(await browser.request(FILES))).toBe("repository_not_found");
  });
});
