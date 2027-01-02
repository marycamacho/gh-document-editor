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
  /** What GitHub answers for the older protection instead. */
  protectionAnswer?: Answer;
  /** Runs while GitHub is "answering" the rules check. */
  whileCheckingRules?: () => Promise<void>;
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
  requiresLinearHistory: false,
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
  installations: {
    id: number;
    account: string;
    type: "User" | "Organization";
    repos: Repo[];
    /** What GitHub answers for this installation's repositories instead. */
    reposAnswer?: Answer;
  }[] = [];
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
      const found = this.installations.find((i) => i.id === Number(installation[1]))!;
      if (found.reposAnswer) return found.reposAnswer;
      const repos = visible(found.repos);
      return {
        json: {
          total_count: repos.length,
          repositories: slice(repos).map((r) => ({
            id: 100 + found.repos.indexOf(r),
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
      await repo.whileCheckingRules?.();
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
      if (repo.protectionAnswer) return repo.protectionAnswer;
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
    "This repository cannot be used with Wordwell because it has rules that prevent saving to it. Wordwell works with repositories that allow saving directly, or through pull requests that need no approvals and no checks.",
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
      incomplete: false,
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
      incomplete: false,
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
      id: 100,
      owner: repository.owner,
      name: repository.name,
      defaultBranch: "main",
      access: "write",
      status: "unchecked",
      installationId: 1,
      installationUrl: "https://github.com/settings/installations/1",
    });
  };
  const mergeMethods = expect.any(Array);
  const direct = { publishing: "direct", readOnly: false, mergeMethods };
  const viaPullRequest = { publishing: "pull-request", readOnly: false, mergeMethods };

  it.each([
    [
      "directly when nothing requires a pull request",
      repo("a", { rulesets: ["deletion"] }),
      direct,
    ],
    [
      "through a pull request when a ruleset requires one",
      repo("b", { rulesets: [pr(0)] }),
      viaPullRequest,
    ],
    [
      "through a pull request when older protection requires one",
      repo("c", { protection: { requiredApprovingReviewCount: 0 } }),
      viaPullRequest,
    ],
    ["not at all when approvals are required", repo("d", { rulesets: [pr(2)] }), null],
  ])("is %s", async (_, repository, expected) => {
    expect(await check(repository)).toEqual({ ok: true, value: expected });
  });

  it.each([
    [
      "no team approvals",
      pr(0, { required_reviewers: [{ minimum_approvals: 0, file_patterns: ["*"] }] }),
    ],
    ["an empty list of required reviewers", pr(0, { required_reviewers: [] })],
    [
      "settings that never wait for anyone",
      pr(0, {
        allowed_merge_methods: ["merge", "squash"],
        dismiss_stale_reviews_on_push: true,
        dismissal_restriction: { users: [] },
        require_extra_approval_for_unattributed_changes: true,
      }),
    ],
  ])("accepts a pull request rule with %s", async (_, rule) => {
    expect(await check(repo("e", { rulesets: [rule] }))).toEqual({
      ok: true,
      value: viaPullRequest,
    });
  });

  it.each([
    [
      "an approval from a team",
      pr(0, { required_reviewers: [{ minimum_approvals: 1, file_patterns: ["*"] }] }),
    ],
    ["a setting Wordwell does not know", pr(0, { a_setting_added_later: true })],
    ["the last push approved by someone else", pr(0, { require_last_push_approval: true })],
  ])("refuses a pull request rule that requires %s", async (_, rule) => {
    expect(await check(repo("f", { rulesets: [rule] }))).toEqual({ ok: true, value: null });
  });
});

describe("the ways a pull request can be merged", () => {
  it.each<[string, Partial<Repo>, string[]]>([
    ["are all three without rules about them", {}, ["squash", "rebase", "merge"]],
    [
      "are the ones a ruleset allows",
      { rulesets: [pr(0, { allowed_merge_methods: ["merge", "rebase"] })] },
      ["rebase", "merge"],
    ],
    [
      "leave out a merge commit when a ruleset needs a simple history",
      { rulesets: [pr(0), "required_linear_history"] },
      ["squash", "rebase"],
    ],
    [
      "leave out a merge commit when older protection needs a simple history",
      { protection: { requiredApprovingReviewCount: 0, requiresLinearHistory: true } },
      ["squash", "rebase"],
    ],
  ])("%s", async (_, extra, mergeMethods) => {
    github.install(repo("a", extra));
    const allowed = await publishingAllowed(new GitHubApi(ANA), {
      id: 100,
      owner: "team",
      name: "a",
      defaultBranch: "main",
      access: "write",
      status: "unchecked",
      installationId: 1,
      installationUrl: "",
    });
    expect(allowed).toMatchObject({ ok: true, value: { mergeMethods } });
  });
});

describe("a private repository on a free GitHub plan", () => {
  const needsPlan: Answer = {
    json: {
      message: "Upgrade to GitHub Pro or make this repository public to enable this feature.",
    },
    status: 403,
  };

  it("has no rulesets, so it can be used and is reported as added", async () => {
    const browser = await signedIn();
    await list(browser);
    const id = github.install(repo("private-notes", { rulesAnswer: needsPlan }));
    await browser.post("/api/repositories/refresh");
    const body = await (await added(browser, id)).json();
    expect(body).toMatchObject({
      added: [{ owner: "team", name: "private-notes", access: "write" }],
      unusable: [],
    });
    expect(await names(browser)).toEqual(["private-notes"]);
  });

  it("stays unusable when its older protection requires approvals", async () => {
    github.install(
      repo("private-notes", {
        rulesAnswer: needsPlan,
        protection: { requiredApprovingReviewCount: 1 },
      }),
    );
    expect(await names(await signedIn())).toEqual([]);
  });

  it("is not dropped when GitHub refuses the rules check for another reason", async () => {
    github.install(
      repo("handbook", {
        rulesAnswer: { json: { message: "Resource not accessible by integration" }, status: 403 },
      }),
    );
    const browser = await signedIn();
    const response = await browser.request("/api/repositories");
    expect(await response.json()).toEqual({ repositories: [], checking: false, incomplete: true });
    delete github.installations[0]!.repos[0]!.rulesAnswer;
    expect((await open(browser, "team/handbook")).status).toBe(200);
    expect(await names(browser)).toEqual(["handbook"]);
  });
});

describe("when one repository or installation fails", () => {
  const broken: Answer = { json: {}, status: 502 };

  it("lists the rest and says some could not be checked", async () => {
    github.install(repo("handbook"), repo("broken", { rulesAnswer: broken }));
    const response = await (await signedIn()).request("/api/repositories");
    expect(await response.json()).toEqual({
      repositories: [{ owner: "team", name: "handbook", access: "write" }],
      checking: false,
      incomplete: true,
    });
  });

  it("lists the other installations' repositories when GitHub refuses one installation", async () => {
    github.install(repo("handbook"));
    github.install(repo("suspended"));
    github.installations[1]!.reposAnswer = { json: { message: "Forbidden" }, status: 403 };
    const response = await (await signedIn()).request("/api/repositories");
    expect(await response.json()).toEqual({
      repositories: [{ owner: "team", name: "handbook", access: "write" }],
      checking: false,
      incomplete: true,
    });
  });

  it("does not open a repository whose check failed", async () => {
    github.install(repo("broken", { rulesAnswer: broken }));
    const response = await open(await signedIn(), "team/broken");
    expect(response.status).toBe(503);
    expect(await message(response)).toBe(
      "This repository could not be checked. Tap Refresh to try again.",
    );
  });

  it("stops waiting on GitHub after a few unanswered checks in a row, and the asking ends", async () => {
    github.install(
      ...Array.from({ length: 60 }, (_, i) => repo(`broken-${i}`, { rulesAnswer: broken })),
    );
    github.install(repo("handbook"));
    const browser = await signedIn();
    const body = await (await browser.request("/api/repositories")).json();
    expect(body).toEqual({ repositories: [], checking: false, incomplete: true });
    expect(calls.filter((c) => c.includes("/rules/branches/"))).toHaveLength(3);

    // Once GitHub answers again, Refresh checks them all.
    for (const r of github.installations[0]!.repos) delete r.rulesAnswer;
    await browser.post("/api/repositories/refresh");
    expect(await fullList(browser)).toHaveLength(61);
  });

  it("keeps checking after an answer that is refused rather than missing", async () => {
    const refused: Answer = {
      json: { message: "Resource not accessible by integration" },
      status: 403,
    };
    github.install(
      ...Array.from({ length: 5 }, (_, i) => repo(`refused-${i}`, { rulesAnswer: refused })),
      repo("zz-handbook"),
    );
    expect(await names(await signedIn())).toEqual(["zz-handbook"]);
  });

  it("says GitHub is asking us to slow down when it does so without the usual signs", async () => {
    github.install(
      repo("handbook", {
        rulesAnswer: {
          json: { message: "You have exceeded a secondary rate limit." },
          status: 403,
        },
      }),
    );
    const response = await (await signedIn()).request("/api/repositories");
    expect(response.status).toBe(429);
  });

  it("says GitHub is asking us to slow down when its GraphQL API runs out", async () => {
    github.install(
      repo("handbook", {
        protectionAnswer: {
          json: { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] },
          headers: { "x-ratelimit-remaining": "0" },
        },
      }),
    );
    const response = await (await signedIn()).request("/api/repositories");
    expect(response.status).toBe(429);
    expect(await message(response)).toBe(
      "GitHub is asking us to slow down. Try again in a minute.",
    );
  });

  it("uses a GraphQL answer that arrives with no requests left", async () => {
    github.install(
      repo("handbook", {
        protectionAnswer: {
          json: { data: { repository: { ref: { refUpdateRule: null } } } },
          headers: { "x-ratelimit-remaining": "0" },
        },
      }),
    );
    expect(await names(await signedIn())).toEqual(["handbook"]);
  });
});

const added = (browser: Browser, installation: number | string) =>
  browser.request(`/api/repositories/added?installation_id=${installation}`);

/** Asks about the added repositories until every rules check is done, as the web app does. */
async function fullyAdded(browser: Browser, installation: number) {
  for (let i = 0; i < 20; i++) {
    const body = await (
      await added(browser, installation)
    ).json<{
      checking: boolean;
      known: boolean;
      added: { name: string }[];
      unusable: { name: string }[];
    }>();
    if (!body.checking) return body;
  }
  throw new Error("Adding never finished checking");
}

describe("adding repositories", () => {
  it("reports what was added, and each repository that cannot be used with a link to remove it", async () => {
    const browser = await signedIn();
    await list(browser);
    const id = github.install(repo("handbook"), repo("reviewed", { rulesets: [pr(1)] }));
    await browser.post("/api/repositories/refresh");
    expect(await (await added(browser, id)).json()).toEqual({
      known: true,
      added: [{ owner: "team", name: "handbook", access: "write" }],
      unusable: [
        {
          owner: "team",
          name: "reviewed",
          removeUrl: `https://github.com/settings/installations/${id}`,
        },
      ],
      checking: false,
      incomplete: false,
    });
    expect(await names(browser)).toEqual(["handbook"]);
  });

  it("reports only the new repository when one is added to an existing installation", async () => {
    const id = github.install(repo("handbook"));
    const browser = await signedIn();
    await list(browser);
    github.installations[0]!.repos.push(repo("notes"));
    await browser.post("/api/repositories/refresh");
    expect(await fullyAdded(browser, id)).toMatchObject({
      known: true,
      added: [{ name: "notes" }],
      unusable: [],
    });
  });

  it("reports nothing as added when the person comes back after removing a repository", async () => {
    const id = github.install(repo("handbook"), repo("notes"));
    const browser = await signedIn();
    await list(browser);
    github.installations[0]!.repos.pop();
    await browser.post("/api/repositories/refresh");
    expect(await fullyAdded(browser, id)).toMatchObject({ known: true, added: [], unusable: [] });
  });

  it("still knows what is new while checks continue over several requests", async () => {
    const id = github.install(repo("handbook"));
    const browser = await signedIn();
    await list(browser);
    github.installations[0]!.repos.push(...Array.from({ length: 30 }, (_, i) => repo(`doc-${i}`)));
    const first = await browser.post("/api/repositories/refresh");
    expect(await first.json()).toMatchObject({ checking: true });
    const body = await fullyAdded(browser, id);
    expect(body.added).toHaveLength(30);
    expect(body.added.map((r) => r.name)).not.toContain("handbook");
  });

  it("still reports a repository that cannot be used after GitHub asked us to slow down", async () => {
    const id = github.install(repo("handbook"));
    const browser = await signedIn();
    await list(browser);
    const reviewed = repo("reviewed", {
      rulesets: [pr(1)],
      rulesAnswer: { json: { message: "API rate limit exceeded" }, status: 429 },
    });
    github.installations[0]!.repos.push(repo("notes"), reviewed);
    await browser.post("/api/repositories/refresh");
    expect((await added(browser, id)).status).toBe(429);

    // The person tries again later, with a Refresh first as the page does.
    delete reviewed.rulesAnswer;
    await browser.post("/api/repositories/refresh");
    expect(await fullyAdded(browser, id)).toMatchObject({
      known: true,
      added: [{ name: "notes" }],
      unusable: [{ name: "reviewed" }],
    });
  });

  it("reports everything as available when there was no earlier list", async () => {
    // The person signed in after coming back from GitHub.
    const id = github.install(repo("handbook"), repo("notes"));
    const browser = await signedIn();
    await browser.post("/api/repositories/refresh");
    expect(await fullyAdded(browser, id)).toMatchObject({
      known: false,
      added: [{ name: "handbook" }, { name: "notes" }],
    });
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
});

describe("a list replaced while a slower request is still working", () => {
  it("is not overwritten by the slower request", async () => {
    github.install(...Array.from({ length: 30 }, (_, i) => repo(`doc-${i}`)));
    const browser = await signedIn();
    const first = await browser.request("/api/repositories");
    expect(await first.json()).toMatchObject({ checking: true });

    // While the next request is still checking rules, another tab refreshes
    // and gets a newer list, with a repository that was just added.
    const other = new Browser(newVisitor());
    other.cookies.set(SESSION_COOKIE, browser.cookies.get(SESSION_COOKIE)!);
    const slow = github.installations[0]!.repos.at(-1)!;
    slow.whileCheckingRules = async () => {
      slow.whileCheckingRules = undefined;
      github.installations[0]!.repos.push(repo("zz-added"));
      await other.post("/api/repositories/refresh");
    };
    await browser.request("/api/repositories");

    const after = await fullList(browser);
    expect(after.map((r) => r.name)).toContain("zz-added");
  });
});

describe("two Refreshes at once", () => {
  it("keep the one that fetched last, whichever finishes last", async () => {
    github.install(...Array.from({ length: 30 }, (_, i) => repo(`doc-${i}`)));
    const browser = await signedIn();
    const other = new Browser(newVisitor());
    other.cookies.set(SESSION_COOKIE, browser.cookies.get(SESSION_COOKIE)!);

    // The first Refresh is still checking rules when the second one fetches a
    // newer list and finishes first.
    const slow = github.installations[0]!.repos[0]!;
    slow.whileCheckingRules = async () => {
      slow.whileCheckingRules = undefined;
      github.installations[0]!.repos.push(repo("zz-added"));
      await other.post("/api/repositories/refresh");
    };
    await browser.post("/api/repositories/refresh");

    expect((await fullList(browser)).map((r) => r.name)).toContain("zz-added");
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

  /** A browser that sends requests to a route of the test's own, signed in as Ana. */
  async function withChangeRoute() {
    const routes: Route[] = [
      {
        method: "POST",
        path: "/test/change",
        access: "repository",
        needs: "write",
        handle: () => new Response("changed"),
      },
    ];
    const browser = new Browser(newVisitor(), (request, env) =>
      handleRequest(routes, request, env),
    );
    const real = await signedIn();
    browser.cookies.set(SESSION_COOKIE, real.cookies.get(SESSION_COOKIE)!);
    return { browser, real };
  }

  it("refuses a change from a person with read access", async () => {
    github.install(repo("handbook"), repo("notes", { push: { [ANA]: false } }));
    const { browser } = await withChangeRoute();
    expect(await (await browser.post("/test/change?repository=team/handbook")).text()).toBe(
      "changed",
    );
    const refused = await browser.post("/test/change?repository=team/notes");
    expect(refused.status).toBe(403);
    expect(await message(refused)).toBe("You can read this repository, but you cannot change it.");
  });

  it("gives read access to someone who can write but whose branch protection stops them publishing", async () => {
    github.install(repo("handbook", { protection: { viewerCanPush: false } }));
    const { browser, real } = await withChangeRoute();
    expect(await list(real)).toEqual([{ owner: "team", name: "handbook", access: "read" }]);
    expect((await open(real, "team/handbook")).status).toBe(200);
    const refused = await browser.post("/test/change?repository=team/handbook");
    expect(refused.status).toBe(403);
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

  it("tries a failed rules check again on Refresh", async () => {
    github.install(repo("handbook", { rulesAnswer: { json: {}, status: 502 } }));
    const browser = await signedIn();
    expect(await names(browser)).toEqual([]);
    delete github.installations[0]!.repos[0]!.rulesAnswer;
    expect(await names(browser)).toEqual([]);
    await browser.post("/api/repositories/refresh");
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
