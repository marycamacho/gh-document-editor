import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubApi, REQUEST_BUDGET } from "../src/github-api";
import { SESSION_COOKIE } from "../src/http";
import { publishingAllowed } from "../src/repositories";
import { handleRequest, type Route } from "../src/router";
import { type Answer, Browser, mockGitHub, newVisitor, tokenAnswer } from "./helpers";

/** What GitHub knows about one repository. */
interface Repo {
  owner: string;
  name: string;
  /** Per person, by their token. A person missing here cannot open it. */
  push: Record<string, boolean>;
  archived?: boolean;
  rulesets?: (string | RulesetRule)[];
  protection?: Partial<typeof NO_PROTECTION> | null;
  /** What GitHub answers for the rules check instead of the rules. */
  rulesAnswer?: Answer;
}

interface RulesetRule {
  type: string;
  parameters?: Record<string, unknown>;
}

/** A ruleset rule that requires a pull request, with its settings. */
const pr = (approvals: number, settings: Record<string, unknown> = {}): RulesetRule => ({
  type: "pull_request",
  parameters: {
    required_approving_review_count: approvals,
    require_code_owner_review: false,
    required_review_thread_resolution: false,
    require_last_push_approval: false,
    dismiss_stale_reviews_on_push: false,
    ...settings,
  },
});

const NO_PROTECTION = {
  requiredApprovingReviewCount: null as number | null,
  requiredStatusCheckContexts: [] as string[],
  requiresCodeOwnerReviews: false,
  requiresConversationResolution: false,
  requiresSignatures: false,
  viewerCanPush: true,
};

/** Two people. Each signs in with the next token: ghu_access_1, then ghu_access_2. */
const ANA = "ghu_access_1";
const BEN = "ghu_access_2";

/**
 * Stands in for GitHub's API. Installations hold repositories. Each person sees
 * the installations and repositories they can open, as GitHub does.
 */
class FakeGitHub {
  installations: { id: number; account: string; type: "User" | "Organization"; repos: Repo[] }[] =
    [];
  /** Replaces every answer, for example to simulate GitHub refusing the token. */
  override: Answer | null = null;

  /** Adds Wordwell to repositories of a personal account. Returns GitHub's installation number. */
  install(...repos: Repo[]): number {
    return this.installFor("User", ...repos);
  }

  installFor(type: "User" | "Organization", ...repos: Repo[]): number {
    const id = this.installations.length + 1;
    this.installations.push({ id, account: repos[0]?.owner ?? "team", type, repos });
    return id;
  }

  answer = async (request: Request): Promise<Answer | undefined> => {
    if (this.override) return this.override;
    const token = (request.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? 1);
    const perPage = Number(url.searchParams.get("per_page") ?? 30);
    const slice = <T>(all: T[]) => all.slice((page - 1) * perPage, page * perPage);
    const visible = (repos: Repo[]) => repos.filter((r) => token in r.push);

    if (url.pathname === "/user/installations") {
      const mine = this.installations.filter((i) => visible(i.repos).length > 0);
      return {
        json: {
          total_count: mine.length,
          installations: slice(mine).map(({ id, account, type }) => ({
            id,
            account: { login: account },
            target_type: type,
          })),
        },
      };
    }
    const installation = /^\/user\/installations\/(\d+)\/repositories$/.exec(url.pathname);
    if (installation) {
      const repos = visible(
        this.installations.find((i) => i.id === Number(installation[1]))!.repos,
      );
      return {
        json: {
          total_count: repos.length,
          repositories: slice(repos).map((r) => ({
            name: r.name,
            owner: { login: r.owner },
            default_branch: "main",
            archived: r.archived ?? false,
            permissions: { admin: false, push: r.push[token], pull: true },
          })),
        },
      };
    }
    const rules = /^\/repos\/([^/]+)\/([^/]+)\/rules\/branches\/main$/.exec(url.pathname);
    if (rules) {
      const repo = this.find(token, rules[1]!, rules[2]!);
      if (!repo) return { json: { message: "Not Found" }, status: 404 };
      if (repo.rulesAnswer) return repo.rulesAnswer;
      return {
        json: slice(repo.rulesets ?? []).map((rule) => ({
          ...(typeof rule === "string" ? { type: rule } : rule),
          ruleset_id: 1,
        })),
      };
    }
    if (url.pathname === "/graphql") {
      const { variables } = await request.json<{ variables: Record<string, string> }>();
      expect(variables.ref).toBe("refs/heads/main");
      const repo = this.find(token, variables.owner!, variables.name!);
      if (!repo) return { json: { data: { repository: null }, errors: [{ type: "NOT_FOUND" }] } };
      const rule = repo.protection ? { ...NO_PROTECTION, ...repo.protection } : null;
      if (rule && !repo.push[token]) rule.viewerCanPush = false;
      return { json: { data: { repository: { ref: { refUpdateRule: rule } } } } };
    }
    return undefined;
  };

  private find(token: string, owner: string, name: string): Repo | undefined {
    return this.installations
      .flatMap((i) => visible(i.repos))
      .find((r) => r.owner === owner && r.name === name);
    function visible(repos: Repo[]) {
      return repos.filter((r) => token in r.push);
    }
  }
}

const repo = (name: string, extra: Partial<Repo> = {}): Repo => ({
  owner: "team",
  name,
  push: { [ANA]: true },
  ...extra,
});

let github: FakeGitHub;
let calls: string[];
let logged: string[];
beforeEach(() => {
  github = new FakeGitHub();
  ({ apiRequests: calls } = mockGitHub({
    tokens: [tokenAnswer(1), tokenAnswer(2)],
    api: github.answer,
  }));
  logged = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push(line));
});

async function signedIn(): Promise<Browser> {
  const browser = new Browser();
  await browser.signIn();
  return browser;
}

const message = async (response: Response) => (await response.json<{ message: string }>()).message;

async function list(browser: Browser) {
  const response = await browser.request("/api/repositories");
  expect(response.status).toBe(200);
  return (await response.json<{ repositories: { name: string }[] }>()).repositories;
}
const names = async (browser: Browser) => (await list(browser)).map((l) => l.name);
/** Asks for the list until every rules check is done, as the web app does. */
async function fullList(browser: Browser) {
  for (let i = 0; i < 50; i++) {
    const response = await browser.request("/api/repositories");
    expect(response.status).toBe(200);
    const body = await response.json<{ repositories: { name: string }[]; checking: boolean }>();
    if (!body.checking) return body.repositories;
  }
  throw new Error("The list never finished checking");
}
const open = (browser: Browser, repository: string) =>
  browser.request(`/api/repository?repository=${encodeURIComponent(repository)}`);

const UNUSABLE = {
  error: "repository_unusable",
  message:
    "This repository cannot be used with Wordwell because it has rules that prevent auto-publishing. Wordwell works with repositories that allow publishing directly, or through pull requests that need no approvals and no checks.",
};

describe("the repository list", () => {
  it("shows the repositories with the GitHub App installed, and what the person can do", async () => {
    github.install(repo("handbook"), repo("notes", { push: { [ANA]: false } }));
    github.install(repo("old", { archived: true }));
    const response = await (await signedIn()).request("/api/repositories");
    expect(await response.json()).toEqual({
      repositories: [
        { owner: "team", name: "handbook", access: "write" },
        { owner: "team", name: "notes", access: "read" },
        { owner: "team", name: "old", access: "read" },
      ],
      checking: false,
    });
  });

  it("is kept with the session, and fetched again only on Refresh", async () => {
    github.install(repo("handbook"));
    const browser = await signedIn();
    expect(await names(browser)).toEqual(["handbook"]);
    const before = calls.length;

    github.install(repo("added"));
    github.installations[0]!.repos = [];
    expect(await names(browser)).toEqual(["handbook"]);
    expect(calls.length).toBe(before);

    const refreshed = await browser.post("/api/repositories/refresh");
    expect(await refreshed.json()).toEqual({
      repositories: [{ owner: "team", name: "added", access: "write" }],
      checking: false,
    });
    expect(await names(browser)).toEqual(["added"]);
  });

  it("is different for two people with different GitHub permissions", async () => {
    github.install(
      repo("shared", { push: { [ANA]: true, [BEN]: false } }),
      repo("anas-only"),
      repo("bens-only", { push: { [BEN]: true } }),
    );
    const ana = await signedIn();
    const ben = await signedIn();
    expect(await list(ana)).toEqual([
      { owner: "team", name: "anas-only", access: "write" },
      { owner: "team", name: "shared", access: "write" },
    ]);
    expect(await list(ben)).toEqual([
      { owner: "team", name: "bens-only", access: "write" },
      { owner: "team", name: "shared", access: "read" },
    ]);
  });

  it("is complete when GitHub answers in several pages, and checks them over several requests", async () => {
    github.install(...Array.from({ length: 250 }, (_, i) => repo(`doc-${i}`)));
    github.install(repo("other"));
    const browser = await signedIn();
    const first = await browser.request("/api/repositories");
    expect(await first.json()).toMatchObject({ checking: true });
    expect(await fullList(browser)).toHaveLength(251);
    expect(calls.filter((c) => c.startsWith("/user/installations/1/"))).toHaveLength(3);
  });

  it("says so when there are too many to list within one request", async () => {
    for (let i = 0; i < REQUEST_BUDGET; i++) github.install(repo(`doc-${i}`));
    const response = await (await signedIn()).request("/api/repositories");
    expect(response.status).toBe(422);
    expect(await message(response)).toMatch(/more repositories than Wordwell can list/);
  });

  it("is empty for a person with no repositories", async () => {
    expect(await list(await signedIn())).toEqual([]);
  });

  it("can be refreshed only by the app itself", async () => {
    const browser = await signedIn();
    const response = await browser.post("/api/repositories/refresh", {
      Origin: "https://elsewhere.test",
    });
    expect(response.status).toBe(403);
  });
});

describe("the rules check", () => {
  async function listAndOpen(repository: Repo) {
    github.install(repository);
    const browser = await signedIn();
    const listed = await list(browser);
    return { listed, opened: await open(browser, `${repository.owner}/${repository.name}`) };
  }

  it.each([
    ["no rules", {}],
    [
      "rules that only stop deletion and forced changes",
      { rulesets: ["deletion", "non_fast_forward"] },
    ],
    [
      "rules that need a simple history or stop new branches",
      { rulesets: ["required_linear_history", "creation"] },
    ],
    ["older protection that only stops deletion and forced changes", { protection: {} }],
    ["a rule requiring a pull request with 0 approvals", { rulesets: ["deletion", pr(0)] }],
    [
      "older protection requiring a pull request with 0 approvals",
      { protection: { requiredApprovingReviewCount: 0 } },
    ],
  ])("lets a repository with %s be used", async (_, extra) => {
    const { listed, opened } = await listAndOpen(repo("handbook", extra));
    expect(listed).toEqual([{ owner: "team", name: "handbook", access: "write" }]);
    expect(opened.status).toBe(200);
    expect(await opened.json()).toEqual({
      repository: { owner: "team", name: "handbook", access: "write" },
    });
  });

  it.each([
    ["requires an approval on pull requests", { rulesets: ["deletion", pr(1)] }],
    [
      "requires a code owner to review pull requests",
      { rulesets: [pr(0, { require_code_owner_review: true })] },
    ],
    [
      "requires comments on pull requests to be resolved",
      { rulesets: [pr(0, { required_review_thread_resolution: true })] },
    ],
    [
      "requires a pull request with 0 approvals and a passing check",
      { rulesets: [pr(0), "required_status_checks"] },
    ],
    ["requires a passing check", { rulesets: ["required_status_checks"] }],
    ["requires signed changes", { rulesets: ["required_signatures"] }],
    ["has a rule Wordwell does not know", { rulesets: ["a_rule_added_later"] }],
    [
      "requires a pull request with 0 approvals and a passing check (older protection)",
      { protection: { requiredApprovingReviewCount: 0, requiredStatusCheckContexts: ["ci"] } },
    ],
    [
      "requires an approval (older protection)",
      { protection: { requiredApprovingReviewCount: 1 } },
    ],
    [
      "requires a passing check (older protection)",
      { protection: { requiredStatusCheckContexts: ["ci"] } },
    ],
    ["limits who can publish (older protection)", { protection: { viewerCanPush: false } }],
  ])("keeps a repository that %s out of the list, and refuses it", async (_, extra) => {
    const { listed, opened } = await listAndOpen(repo("handbook", extra));
    expect(listed).toEqual([]);
    expect(opened.status).toBe(409);
    expect(await opened.json()).toEqual(UNUSABLE);
  });

  it("gives a person who is not an administrator the right answer, for both kinds of rules", async () => {
    // The fake answers as GitHub does for a person without admin rights: the
    // older protection shows that a reader cannot push, whatever the rules.
    github.install(
      repo("plain", { push: { [ANA]: false }, protection: {} }),
      repo("reviewed", {
        push: { [ANA]: false },
        protection: { requiredApprovingReviewCount: 1 },
      }),
      repo("checked", { push: { [ANA]: false }, rulesets: ["required_status_checks"] }),
    );
    expect(await names(await signedIn())).toEqual(["plain"]);
  });

  it("runs once for each session", async () => {
    github.install(repo("handbook"));
    const browser = await signedIn();
    await list(browser);
    const before = calls.length;
    expect((await open(browser, "team/handbook")).status).toBe(200);
    await list(browser);
    expect(calls.length).toBe(before);
  });

  it("runs again after Refresh", async () => {
    github.install(repo("handbook"));
    const browser = await signedIn();
    expect(await names(browser)).toEqual(["handbook"]);
    github.installations[0]!.repos[0]!.rulesets = [pr(1)];
    await browser.post("/api/repositories/refresh");
    expect(await names(browser)).toEqual([]);
  });
});

describe("how a repository publishes", () => {
  const check = (repository: Repo) => {
    github.install(repository);
    return publishingAllowed(new GitHubApi(ANA), {
      owner: repository.owner,
      name: repository.name,
      defaultBranch: "main",
      access: "write",
      status: "unchecked",
      installationId: 1,
      installationUrl: "https://github.com/settings/installations/1",
    });
  };

  it.each([
    [
      "directly when nothing requires a pull request",
      repo("a", { rulesets: ["deletion"] }),
      "direct",
    ],
    [
      "through a pull request when a ruleset requires one",
      repo("b", { rulesets: [pr(0)] }),
      "pull-request",
    ],
    [
      "through a pull request when older protection requires one",
      repo("c", { protection: { requiredApprovingReviewCount: 0 } }),
      "pull-request",
    ],
    ["not at all when approvals are required", repo("d", { rulesets: [pr(2)] }), null],
  ])("is %s", async (_, repository, expected) => {
    expect(await check(repository)).toEqual({ ok: true, value: expected });
  });
});

describe("adding repositories", () => {
  const added = (browser: Browser, installation: number | string) =>
    browser.request(`/api/repositories/added?installation_id=${installation}`);

  it("reports what was added, and each repository that cannot be used with a link to remove it", async () => {
    const browser = await signedIn();
    const id = github.install(repo("handbook"), repo("reviewed", { rulesets: [pr(1)] }));
    await browser.post("/api/repositories/refresh");
    const response = await added(browser, id);
    expect(await response.json()).toEqual({
      added: [{ owner: "team", name: "handbook", access: "write" }],
      unusable: [
        {
          owner: "team",
          name: "reviewed",
          removeUrl: `https://github.com/settings/installations/${id}`,
        },
      ],
      checking: false,
    });
    expect(await names(browser)).toEqual(["handbook"]);
  });

  it("links to the organization's settings for an organization's repository", async () => {
    const browser = await signedIn();
    const id = github.installFor(
      "Organization",
      repo("reviewed", { owner: "acme-docs", rulesets: [pr(1)] }),
    );
    await browser.post("/api/repositories/refresh");
    const body = await (await added(browser, id)).json<{ unusable: { removeUrl: string }[] }>();
    expect(body.unusable[0]!.removeUrl).toBe(
      `https://github.com/organizations/acme-docs/settings/installations/${id}`,
    );
  });

  it("does not trust the number GitHub puts in the address", async () => {
    const mine = github.install(repo("handbook"));
    const someoneElses = github.install(repo("private", { push: { [BEN]: true } }));
    const browser = await signedIn();
    await browser.post("/api/repositories/refresh");
    expect((await added(browser, mine)).status).toBe(200);
    for (const id of [someoneElses, 999, "abc", "", "1;2"]) {
      const response = await added(browser, id);
      expect(response.status).toBe(404);
      expect(await message(response)).toBe(
        "Wordwell could not find the repositories you just added. Tap Refresh to see your list.",
      );
    }
  });

  it("keeps checking over several requests when many repositories were added", async () => {
    const browser = await signedIn();
    const id = github.install(...Array.from({ length: 30 }, (_, i) => repo(`doc-${i}`)));
    const first = await browser.post("/api/repositories/refresh");
    expect(await first.json()).toMatchObject({ checking: true });
    let body = { checking: true, added: [] as unknown[] };
    for (let i = 0; i < 10 && body.checking; i++) body = await (await added(browser, id)).json();
    expect(body.checking).toBe(false);
    expect(body.added).toHaveLength(30);
  });
});

describe("the shared repository check", () => {
  it("refuses a repository that is not in the person's list, without asking GitHub", async () => {
    github.install(repo("handbook"), repo("private", { push: { [BEN]: true } }));
    const browser = await signedIn();
    await list(browser);
    const before = calls.length;
    for (const repository of ["team/private", "team/nothing", "", "team", "team/handbook/extra"]) {
      const response = await open(browser, repository);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: "repository_not_found",
        message: "You no longer have access to this repository.",
      });
    }
    expect(calls.length).toBe(before);
  });

  it("accepts a repository name in any letter case, as GitHub does", async () => {
    github.install(repo("Handbook"));
    expect((await open(await signedIn(), "TEAM/handbook")).status).toBe(200);
  });

  it("removes a repository the person can no longer open", async () => {
    github.install(repo("handbook"));
    const browser = await signedIn();
    github.installations[0]!.repos[0]!.rulesAnswer = {
      json: { message: "Not Found" },
      status: 404,
    };
    expect((await open(browser, "team/handbook")).status).toBe(404);
    expect(await list(browser)).toEqual([]);
  });

  it("refuses a change from a person with read access", async () => {
    const routes: Route[] = [
      {
        method: "POST",
        path: "/test/change",
        access: "repository",
        needs: "write",
        handle: () => new Response("changed"),
      },
    ];
    github.install(repo("handbook"), repo("notes", { push: { [ANA]: false } }));
    const browser = new Browser(newVisitor(), (request, env) =>
      handleRequest(routes, request, env),
    );
    // Share the session cookie of a real sign-in with the test browser.
    const real = await signedIn();
    browser.cookies.set(SESSION_COOKIE, real.cookies.get(SESSION_COOKIE)!);

    expect(await (await browser.post("/test/change?repository=team/handbook")).text()).toBe(
      "changed",
    );
    const refused = await browser.post("/test/change?repository=team/notes");
    expect(refused.status).toBe(403);
    expect(await message(refused)).toBe("You can read this repository, but you cannot change it.");
  });
});

describe("when GitHub has trouble", () => {
  it("signs the person out when GitHub no longer accepts their sign-in", async () => {
    const browser = await signedIn();
    const signedInCookie = browser.cookies.get(SESSION_COOKIE)!;
    github.override = { json: { message: "Bad credentials" }, status: 401 };
    const response = await browser.request("/api/repositories");
    expect(response.status).toBe(401);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    github.override = null;
    // The session itself has ended, not only the cookie.
    browser.cookies.set(SESSION_COOKIE, signedInCookie);
    expect((await browser.request("/api/session")).status).toBe(401);
  });

  it("asks the person to wait when GitHub asks us to slow down", async () => {
    const browser = await signedIn();
    github.override = {
      json: { message: "API rate limit exceeded" },
      status: 403,
      headers: { "x-ratelimit-remaining": "0" },
    };
    const response = await browser.request("/api/repositories");
    expect(response.status).toBe(429);
    expect(await message(response)).toBe(
      "GitHub is asking us to slow down. Try again in a minute.",
    );
  });

  it("says GitHub is not responding when a rules check fails, and tries again next time", async () => {
    github.install(repo("handbook", { rulesAnswer: { json: {}, status: 502 } }));
    const browser = await signedIn();
    expect((await browser.request("/api/repositories")).status).toBe(503);
    expect((await open(browser, "team/handbook")).status).toBe(503);
    delete github.installations[0]!.repos[0]!.rulesAnswer;
    expect(await names(browser)).toEqual(["handbook"]);
  });

  it("never logs repository names", async () => {
    github.install(repo("secret-plans", { rulesAnswer: { json: {}, status: 502 } }));
    const browser = await signedIn();
    await open(browser, "team/secret-plans");
    github.override = { json: {}, status: 500 };
    await browser.post("/api/repositories/refresh");
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("\n")).not.toMatch(/secret-plans|team/);
  });
});
