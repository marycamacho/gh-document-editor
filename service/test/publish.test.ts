import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CanPublishAnswer, ProblemAnswer, PublishAnswer } from "../../shared/api";
import { type Answer, APP_HEADERS, Browser, mockGitHub, tokenAnswer } from "./helpers";

/** Git's identifier for some content, worked out separately from the service's own code. */
async function versionOf(text: string): Promise<string> {
  const content = new TextEncoder().encode(text);
  const all = await new Blob([`blob ${content.length}\0`, content]).arrayBuffer();
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", all))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

type Files = Record<string, { text: string; mode?: number }>;
interface Commit {
  message: string;
  files: Files;
  parent: string | null;
}

/** Every field the service sends GitHub in a change or a query. */
interface Sent {
  base_tree: string;
  tree: string;
  message: string;
  parents: string[];
  sha: string;
  force: boolean;
  ref: string;
  title: string;
  head: string;
  base: string;
  merge_method: string;
  content: string;
  query: string;
  variables: Record<string, string>;
}

/** A repository on GitHub, team/handbook, that stores what is published to it. */
class FakeRepository {
  commits = new Map<string, Commit>();
  trees = new Map<string, Files>();
  branches = new Map<string, string>();
  pulls: { title: string; head: string; state: "open" | "closed"; merged: boolean }[] = [];
  push = true;
  archived = false;
  gone = false;
  ownerType = "Organization";
  rules: unknown[] = [];
  viewerCanPush = true;
  settings = { squashMergeAllowed: true, rebaseMergeAllowed: true, mergeCommitAllowed: true };
  /** Replaces or delays an answer. Gets "METHOD path" and the ordinary answer's maker. */
  intercept: (call: string, ordinary: () => Promise<Answer>) => Promise<Answer> = (_, ordinary) =>
    ordinary();
  mergeMethod: string | null = null;
  private count = 0;

  constructor(files: Record<string, string> | null) {
    if (files) this.commit(files, "Start");
  }

  /** Someone else's change to the default branch. */
  commit(files: Record<string, string>, message = "Someone else"): void {
    const parent = this.branches.get("main") ?? null;
    const before = parent ? this.commits.get(parent)!.files : {};
    const added = Object.fromEntries(Object.entries(files).map(([p, text]) => [p, { text }]));
    this.branches.set("main", this.save({ message, files: { ...before, ...added }, parent }));
  }
  get files(): Files {
    return this.commits.get(this.branches.get("main")!)!.files;
  }
  /** Messages of the commits on the default branch, oldest first. */
  get history(): string[] {
    const messages: string[] = [];
    for (let at = this.branches.get("main") ?? null; at; at = this.commits.get(at)!.parent) {
      messages.unshift(this.commits.get(at)!.message);
    }
    return messages;
  }
  private id = () => (++this.count).toString(16).padStart(40, "0");
  private save(commit: Commit): string {
    const id = this.id();
    this.commits.set(id, commit);
    return id;
  }
  private no = (status: number, message: string): Answer => ({ json: { message }, status });

  answer = async (request: Request): Promise<Answer | undefined> => {
    const url = new URL(request.url);
    const body = request.method === "GET" ? "" : await request.text();
    const call = `${request.method} ${decodeURIComponent(url.pathname)}`;
    return this.intercept(call, () => this.ordinary(call, body));
  };

  private async ordinary(call: string, text: string): Promise<Answer> {
    const body = (text ? JSON.parse(text) : {}) as Sent;
    if (call === "GET /user/installations") {
      const installation = { id: 1, account: { login: "team" }, target_type: "Organization" };
      return { json: { installations: [installation] } };
    }
    const about = {
      id: 100,
      name: "handbook",
      owner: { login: "team", type: this.ownerType },
      default_branch: "main",
      archived: this.archived,
      permissions: { push: this.push },
    };
    if (call === "GET /user/installations/1/repositories") return { json: { repositories: [about] } };
    if (call === "POST /graphql") return this.graphql(body);
    if (this.gone) return this.no(404, "Not Found");

    const path = call.replace("/repos/team/handbook", "");
    if (path === "GET ") return { json: about };
    if (path === "GET /rules/branches/main") return { json: this.rules };
    if (!this.push || this.archived) return this.no(403, "You may not push");
    if (path === "POST /git/trees") {
      const files = { ...this.trees.get(body.base_tree)! };
      const entries = body.tree as unknown as { path: string; mode: string; content: string }[];
      for (const { path, mode, content } of entries) {
        files[path] = { text: content, mode: parseInt(mode, 8) };
      }
      const sha = this.id();
      this.trees.set(sha, files);
      return { json: { sha }, status: 201 };
    }
    if (path === "POST /git/commits") {
      const [parent] = body.parents;
      const files = this.trees.get(body.tree)!;
      return { json: { sha: this.save({ message: body.message, files, parent: parent! }) } };
    }
    if (path === "PATCH /git/refs/heads/main") {
      expect(body.force).toBe(false);
      const commit = this.commits.get(body.sha)!;
      if (this.rules.length || !this.viewerCanPush) return this.no(422, "Protected branch");
      if (commit.parent !== this.branches.get("main")) {
        return this.no(422, "Update is not a fast forward");
      }
      this.branches.set("main", body.sha);
      return { json: {} };
    }
    if (path === "POST /git/refs") {
      this.branches.set(body.ref.replace("refs/heads/", ""), body.sha);
      return { json: {}, status: 201 };
    }
    if (path === "POST /pulls") {
      expect(body.base).toBe("main");
      this.pulls.push({ title: body.title, head: body.head, state: "open", merged: false });
      return { json: { number: this.pulls.length }, status: 201 };
    }
    const pull = this.pulls[Number(/\/pulls\/(\d+)/.exec(path)?.[1]) - 1];
    if (pull && path.startsWith("PUT")) {
      const commit = this.commits.get(this.branches.get(pull.head)!)!;
      this.mergeMethod = body.merge_method;
      Object.assign(pull, { state: "closed", merged: true });
      const changed = Object.fromEntries(
        Object.entries(commit.files).filter(
          ([p, f]) => this.commits.get(commit.parent!)!.files[p]?.text !== f.text,
        ),
      );
      const parent = this.branches.get("main")!;
      const files = { ...this.files, ...changed };
      this.branches.set("main", this.save({ message: pull.title, files, parent }));
      return { json: { merged: true } };
    }
    if (pull && path.startsWith("PATCH")) {
      expect(body).toEqual({ state: "closed" });
      pull.state = "closed";
      return { json: {} };
    }
    if (pull) return { json: { merged: pull.merged } };
    if (path.startsWith("DELETE /git/refs/heads/wordwell/")) {
      const existed = this.branches.delete(path.replace("DELETE /git/refs/heads/", ""));
      return existed ? { empty: true } : this.no(422, "Reference does not exist");
    }
    if (path.startsWith("PUT /contents/")) {
      expect(this.branches.has("main")).toBe(false);
      const bytes = Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0));
      const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
      this.commit({ [path.replace("PUT /contents/", "")]: text }, body.message);
      return { json: {}, status: 201 };
    }
    throw new Error(`Unplanned call ${call}`);
  }

  private async graphql(body: Sent): Promise<Answer> {
    const { query, variables } = body;
    if (this.gone) return { json: { data: null, errors: [{ type: "NOT_FOUND" }] } };
    if (query.includes("refUpdateRule")) {
      const refUpdateRule = this.viewerCanPush
        ? null
        : { requiredApprovingReviewCount: null, viewerCanPush: false };
      return { json: { data: { repository: { ref: { refUpdateRule } } } } };
    }
    const head = this.branches.get("main");
    if (!head) return { json: { data: { repository: { ...this.settings, ref: null } } } };
    const tree = this.id();
    this.trees.set(tree, this.files);
    const folder = variables.folder!.replace("refs/heads/main:", "");
    const entries = new Map<string, unknown>();
    for (const [path, { text, mode = 0o100644 }] of Object.entries(this.files)) {
      if (folder && !path.startsWith(`${folder}/`)) continue;
      const [name, ...rest] = path.slice(folder ? folder.length + 1 : 0).split("/");
      const file = { name, oid: await versionOf(text), type: "blob", mode };
      entries.set(name!, rest.length ? { name, oid: "0", type: "tree", mode: 0o40000 } : file);
    }
    const ref = { target: { oid: head, tree: { oid: tree } } };
    const repository = { ...this.settings, ref, folder: { entries: [...entries.values()] } };
    return { json: { data: { repository } } };
  }
}

const NEEDS_PULL_REQUEST = {
  type: "pull_request",
  parameters: { required_approving_review_count: 0 },
};
const NEEDS_APPROVAL = { type: "pull_request", parameters: { required_approving_review_count: 1 } };

let github: FakeRepository;
let calls: string[];
let logged: string[];
beforeEach(() => {
  github = new FakeRepository({ "README.md": "Hello\n", "docs/guide.md": "One\nTwo\n" });
  logged = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push(line));
  ({ apiRequests: calls } = mockGitHub({
    tokens: [tokenAnswer(1)],
    api: (request) => github.answer(request),
  }));
});

/** Signed in, with the repository list already fetched. */
async function signedIn(): Promise<Browser> {
  const browser = new Browser();
  await browser.signIn();
  await browser.request("/api/repositories");
  return browser;
}

function publish(browser: Browser, path: string, text: BodyInit, base: string | null) {
  const query = new URLSearchParams({ repository: "team/handbook", path });
  if (base !== null) query.set("base", base);
  return browser.request(`/api/document?${query.toString()}`, {
    method: "PUT",
    headers: APP_HEADERS,
    body: text,
  });
}
const edit = async (browser: Browser, text = "New\n") =>
  publish(browser, "docs/guide.md", text, await versionOf("One\nTwo\n"));
const answerOf = (response: Response) => response.json<ProblemAnswer>();
const onlyMainIsLeft = () => expect([...github.branches.keys()]).toEqual(["main"]);

describe("publishing an edit", () => {
  it("needs sign-in", async () => {
    const response = await publish(new Browser(), "README.md", "Changed\n", null);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "signed_out" });
  });

  it("adds one change to the default branch", async () => {
    const response = await edit(await signedIn());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: await versionOf("New\n") } satisfies PublishAnswer);
    expect(github.history).toEqual(["Start", "Docs: update docs/guide.md"]);
    expect(github.files["docs/guide.md"]!.text).toBe("New\n");
    expect(github.files["README.md"]!.text).toBe("Hello\n");
  });

  it("ends the notice that the person is editing it", async () => {
    const browser = await signedIn();
    const notices = env.EDITING.getByName("100");
    await browser.post(`/api/editing?repository=team/handbook&path=docs/guide.md`);
    expect(await notices.others(0)).toHaveLength(1);
    await edit(browser);
    expect(await notices.others(0)).toEqual([]);
  });

  it("works when the notice cannot be changed", async () => {
    const browser = await signedIn();
    vi.spyOn(env.EDITING, "getByName").mockImplementation(() => {
      throw new Error("down");
    });
    expect((await edit(browser)).status).toBe(200);
    expect(logged).toEqual([JSON.stringify({ event: "editing_notice_left" })]);
  });

  it("stores exactly what was typed", async () => {
    const text = '\uFEFF# Café\r\n\r\n  trailing  \n\tmixed "ends"\r\n\u{1F600} no last line';
    await edit(await signedIn(), text);
    expect(github.files["docs/guide.md"]!.text).toBe(text);
  });

  it("keeps a file's permission to run", async () => {
    github.files["docs/guide.md"]!.mode = 0o100755;
    await edit(await signedIn());
    expect(github.files["docs/guide.md"]!.mode).toBe(0o100755);
  });

  it("publishes nothing when the document changed since the person started", async () => {
    const browser = await signedIn();
    github.commit({ "docs/guide.md": "Theirs\n" });
    const response = await edit(browser);
    expect(response.status).toBe(409);
    expect((await answerOf(response)).error).toBe("document_changed");
    expect(github.files["docs/guide.md"]!.text).toBe("Theirs\n");
    expect(github.history).toHaveLength(2);
  });

  it("publishes nothing when the document is no longer there", async () => {
    const browser = await signedIn();
    delete github.files["docs/guide.md"];
    expect((await answerOf(await edit(browser))).error).toBe("document_moved");
    expect(github.history).toEqual(["Start"]);
  });

  it("refuses text that is not text, and a base that is not a version", async () => {
    const browser = await signedIn();
    const bytes = new Uint8Array([0xff, 0xfe, 0x00]);
    const base = await versionOf("One\nTwo\n");
    for (const response of [
      await publish(browser, "docs/guide.md", bytes, base),
      await publish(browser, "docs/guide.md", "x", "main"),
    ]) {
      expect((await answerOf(response)).error).toBe("text_not_readable");
    }
    expect(github.history).toEqual(["Start"]);
  });

  it.each(["docs/x.txt", "../x.md", ".github/x.md", "docs/.x.md", ""])(
    "refuses the path %j",
    async (path) => {
      const response = await publish(await signedIn(), path, "x", null);
      expect((await answerOf(response)).error).toBe("path_not_allowed");
      expect(github.history).toEqual(["Start"]);
    },
  );

  it("is refused when another site asks for it", async () => {
    const browser = await signedIn();
    const response = await browser.request(
      "/api/document?repository=team/handbook&path=docs/new.md",
      { method: "PUT", headers: { Origin: "https://elsewhere.test" }, body: "x" },
    );
    expect(response.status).toBe(403);
    expect(github.history).toEqual(["Start"]);
  });
});

describe("creating a document", () => {
  it("adds it, in a new folder too", async () => {
    const browser = await signedIn();
    expect((await publish(browser, "plans/2027/goals.md", "Goals\n", null)).status).toBe(200);
    expect(github.history).toEqual(["Start", "Docs: create plans/2027/goals.md"]);
    expect(github.files["plans/2027/goals.md"]!.text).toBe("Goals\n");
  });

  it.each(["docs/guide.md", "docs/Guide.md", "docs/GUIDE.MD"])(
    "does not accept %s next to guide.md",
    async (path) => {
      const response = await publish(await signedIn(), path, "Mine\n", null);
      expect(response.status).toBe(409);
      expect((await answerOf(response)).error).toBe("name_taken");
      expect(github.history).toEqual(["Start"]);
    },
  );

  it("works in a repository with nothing in it yet", async () => {
    github = new FakeRepository(null);
    const text = "# Café\n".repeat(3000);
    expect((await publish(await signedIn(), "first.md", text, null)).status).toBe(200);
    expect(github.files["first.md"]!.text).toBe(text);
  });
});

describe("trying again", () => {
  it("does not publish twice when the first answer never arrived", async () => {
    const browser = await signedIn();
    github.intercept = async (call, ordinary) => {
      const answer = await ordinary();
      return call.startsWith("PATCH") ? { networkError: true } : answer;
    };
    expect((await edit(browser)).status).toBe(503);
    github.intercept = (_, ordinary) => ordinary();
    expect((await edit(browser)).status).toBe(200);
    expect(github.history).toEqual(["Start", "Docs: update docs/guide.md"]);
  });

  it("does not create a document twice either", async () => {
    const browser = await signedIn();
    await publish(browser, "new.md", "New\n", null);
    expect((await publish(browser, "new.md", "New\n", null)).status).toBe(200);
    expect(github.history).toHaveLength(2);
  });

  it("works after GitHub asked us to slow down", async () => {
    const browser = await signedIn();
    github.intercept = async (call, ordinary) =>
      call.endsWith("/git/commits") ? { json: {}, status: 429 } : ordinary();
    const response = await edit(browser);
    expect((await answerOf(response)).error).toBe("github_rate_limited");
    github.intercept = (_, ordinary) => ordinary();
    expect((await edit(browser)).status).toBe(200);
    expect(github.history).toHaveLength(2);
  });
});

describe.each([
  ["directly", []],
  ["through a pull request", [NEEDS_PULL_REQUEST]],
])("when someone else publishes at the same moment, %s", (_, rules) => {
  beforeEach(() => {
    github.rules = rules;
  });
  /** Runs `change` once, just after this publish has made its commit. */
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

  it("both succeed for different documents", async () => {
    const browser = await signedIn();
    meanwhile(() => github.commit({ "README.md": "Theirs\n" }));
    expect((await edit(browser)).status).toBe(200);
    expect(github.files["README.md"]!.text).toBe("Theirs\n");
    expect(github.files["docs/guide.md"]!.text).toBe("New\n");
    expect(github.history).toEqual(["Start", "Someone else", "Docs: update docs/guide.md"]);
    onlyMainIsLeft();
  });

  it("nothing is overwritten for the same document", async () => {
    const browser = await signedIn();
    meanwhile(() => github.commit({ "docs/guide.md": "Theirs\n" }));
    expect((await answerOf(await edit(browser))).error).toBe("document_changed");
    expect(github.files["docs/guide.md"]!.text).toBe("Theirs\n");
    onlyMainIsLeft();
    expect(github.pulls.every((p) => p.state === "closed" && !p.merged)).toBe(true);
  });
});

describe("a repository that requires a pull request", () => {
  beforeEach(() => {
    github.rules = [NEEDS_PULL_REQUEST];
  });

  it("gets one, merged at once as one change, and its branch is deleted", async () => {
    const branches: string[] = [];
    const browser = await signedIn();
    github.intercept = (_, ordinary) => {
      branches.push(...github.branches.keys());
      return ordinary();
    };
    expect((await edit(browser)).status).toBe(200);
    expect(github.pulls).toEqual([
      expect.objectContaining({ title: "Docs: update docs/guide.md", merged: true }),
    ]);
    expect(branches).toContainEqual(expect.stringMatching(/^wordwell\/[\w-]{43}$/));
    expect(github.mergeMethod).toBe("squash");
    expect(github.history).toHaveLength(2);
    onlyMainIsLeft();
  });

  it("is merged in a way both its rules and its settings allow", async () => {
    github.rules = [
      {
        type: "pull_request",
        parameters: {
          required_approving_review_count: 0,
          allowed_merge_methods: ["squash", "merge"],
        },
      },
    ];
    github.settings.squashMergeAllowed = false;
    expect((await edit(await signedIn())).status).toBe(200);
    expect(github.mergeMethod).toBe("merge");
  });

  it("is left clean when the merge is refused", async () => {
    const browser = await signedIn();
    github.intercept = async (call, ordinary) =>
      call.endsWith("/merge") ? { json: { message: "Not allowed" }, status: 405 } : ordinary();
    const answer = await answerOf(await edit(browser));
    expect(answer.error).toBe("publish_refused");
    expect(answer.refusal).toEqual({
      cause: "rules",
      ownerIs: "organization",
      reason: "Not allowed",
    });
    expect(github.pulls).toEqual([expect.objectContaining({ state: "closed", merged: false })]);
    expect(github.history).toEqual(["Start"]);
    onlyMainIsLeft();
  });

  it("waits a moment when GitHub is not ready to merge yet", async () => {
    const browser = await signedIn();
    let asked = 0;
    github.intercept = async (call, ordinary) =>
      call.endsWith("/merge") && ++asked === 1 ? { json: {}, status: 405 } : ordinary();
    expect((await edit(browser)).status).toBe(200);
    expect(github.pulls).toHaveLength(1);
  });

  it("counts as published when it was merged but the answer was lost", async () => {
    const browser = await signedIn();
    github.intercept = async (call, ordinary) => {
      const answer = await ordinary();
      return call.endsWith("/merge") ? { networkError: true } : answer;
    };
    expect((await edit(browser)).status).toBe(200);
    expect(github.history).toHaveLength(2);
    onlyMainIsLeft();
  });

  it("is used when the rule is new since the list was fetched", async () => {
    github.rules = [];
    const browser = await signedIn();
    github.rules = [NEEDS_PULL_REQUEST];
    expect((await edit(browser)).status).toBe(200);
    expect(github.pulls).toHaveLength(1);
    onlyMainIsLeft();
  });
});

describe("a publish that needs an owner or admin to act", () => {
  it.each<[string, () => void, string]>([
    ["new rules", () => (github.rules = [NEEDS_APPROVAL]), "rules"],
    ["lost write access", () => (github.push = false), "access"],
    ["lost access of any kind", () => (github.gone = true), "access"],
    ["an archived repository", () => (github.archived = true), "archived"],
    ["protection that leaves the person out", () => (github.viewerCanPush = false), "access"],
  ])("says so for %s, and publishes nothing", async (_, change, cause) => {
    const browser = await signedIn();
    change();
    const answer = await answerOf(await edit(browser));
    expect(answer.error).toBe("publish_refused");
    expect(answer.refusal?.cause).toBe(cause);
    expect(github.history).toEqual(["Start"]);
    expect(logged.join()).not.toMatch(/handbook|guide|ghu_/);
  });

  it("says who owns a personal repository", async () => {
    const browser = await signedIn();
    github.ownerType = "User";
    github.archived = true;
    expect((await answerOf(await edit(browser))).refusal?.ownerIs).toBe("person");
  });

  it("gives the same reason on another try, and works once it is fixed", async () => {
    const browser = await signedIn();
    github.archived = true;
    await edit(browser);
    expect((await answerOf(await edit(browser))).refusal?.cause).toBe("archived");
    github.archived = false;
    expect((await edit(browser)).status).toBe(200);
    expect(github.history).toHaveLength(2);
  });

  it.each<[string, () => void]>([
    ["read access", () => (github.push = false)],
    ["an archived repository", () => (github.archived = true)],
    ["protection that leaves them out", () => (github.viewerCanPush = false)],
  ])("refuses a person who could only read from the start: %s", async (_, change) => {
    change();
    const browser = await signedIn();
    const before = calls.length;
    expect((await answerOf(await edit(browser))).error).toBe("publish_refused");
    expect(calls.slice(before).filter((c) => c.includes("/git/"))).toEqual([]);
    expect(github.history).toEqual(["Start"]);
  });
});

describe("the check before an edit starts", () => {
  const ask = async (browser: Browser) => {
    const response = await browser.request("/api/can-publish?repository=team/handbook");
    return response.json<CanPublishAnswer>();
  };

  it("needs sign-in", async () => {
    expect(await ask(new Browser())).toMatchObject({ error: "signed_out" });
  });

  it("says yes when GitHub does", async () => {
    expect(await ask(await signedIn())).toEqual({ canPublish: true });
  });

  it.each<[string, () => void]>([
    ["lost write access", () => (github.push = false)],
    ["an archived repository", () => (github.archived = true)],
    ["protection that leaves the person out", () => (github.viewerCanPush = false)],
  ])("says no for %s, and marks the repository read-only", async (_, change) => {
    const browser = await signedIn();
    change();
    expect(await ask(browser)).toEqual({ canPublish: false });
    const list = await browser.request("/api/repositories");
    expect(await list.json()).toMatchObject({ repositories: [{ access: "read" }] });
  });
});
