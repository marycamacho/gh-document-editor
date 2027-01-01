/**
 * The repository list, the rules check, and the shared check that a repository is in
 * the person's list (spec sections 3.1 to 3.3 and 5.4).
 */
import type { ApiProblem, ApiResult, GitHubApi } from "./github-api";
import { clearCookie, problem, SESSION_COOKIE } from "./http";
import { log } from "./log";
import type { Route, SignedInContext } from "./router";

export type Access = "read" | "write";
/** `unchecked` until the rules check has run for this repository in this session. */
export type RepositoryStatus = "unchecked" | "usable" | "unusable";
/** How a publish reaches the default branch (spec section 3.3). */
export type Publishing = "direct" | "pull-request";

export interface Repository {
  owner: string;
  name: string;
  defaultBranch: string;
  access: Access;
  status: RepositoryStatus;
  /** Set once the rules check finds the repository usable. */
  publishing?: Publishing;
  /** The GitHub App installation that gives Wordwell access to it. */
  installationId: number;
  /** Where its owner can remove Wordwell from it on GitHub. */
  installationUrl: string;
}

/**
 * What the web app receives. Only usable repositories are ever sent, so there
 * is no status, and the default branch stays on the service.
 */
export interface RepositoryView {
  owner: string;
  name: string;
  access: Access;
}

const view = ({ owner, name, access }: Repository): RepositoryView => ({ owner, name, access });

const PAGE_SIZE = 100;

interface GitHubInstallation {
  id: number;
  account: { login: string } | null;
  target_type: string;
}

interface GitHubRepo {
  name: string;
  owner: { login: string };
  default_branch: string;
  archived?: boolean;
  permissions?: { push?: boolean };
}

/** Every page of a list, one request at a time. */
async function allPages<Body, Item>(
  github: GitHubApi,
  path: string,
  items: (body: Body) => Item[],
): Promise<ApiResult<Item[]>> {
  const all: Item[] = [];
  for (let page = 1; ; page++) {
    const separator = path.includes("?") ? "&" : "?";
    const result = await github.get<Body>(`${path}${separator}per_page=${PAGE_SIZE}&page=${page}`);
    if (!result.ok) return result;
    const found = items(result.value);
    all.push(...found);
    if (found.length < PAGE_SIZE) return { ok: true, value: all };
  }
}

function installationUrl({ id, account, target_type }: GitHubInstallation): string {
  return target_type === "Organization" && account
    ? `https://github.com/organizations/${encodeURIComponent(account.login)}/settings/installations/${id}`
    : `https://github.com/settings/installations/${id}`;
}

/** The repositories that have the GitHub App installed and that this person can open. */
export async function fetchRepositories(github: GitHubApi): Promise<ApiResult<Repository[]>> {
  const installations = await allPages(
    github,
    "/user/installations",
    (body: { installations: GitHubInstallation[] }) => body.installations,
  );
  if (!installations.ok) return installations;

  const perInstallation = await Promise.all(
    installations.value.map((installation) =>
      allPages(
        github,
        `/user/installations/${installation.id}/repositories`,
        (body: { repositories: GitHubRepo[] }) => body.repositories,
      ),
    ),
  );
  const repositories: Repository[] = [];
  for (const [i, result] of perInstallation.entries()) {
    if (!result.ok) return result;
    const installation = installations.value[i]!;
    for (const repo of result.value) {
      repositories.push({
        owner: repo.owner.login,
        name: repo.name,
        defaultBranch: repo.default_branch,
        // GitHub refuses every change to an archived repository.
        access: repo.permissions?.push && !repo.archived ? "write" : "read",
        status: "unchecked",
        installationId: installation.id,
        installationUrl: installationUrl(installation),
      });
    }
  }
  const key = (r: Repository) => `${r.owner}/${r.name}`;
  repositories.sort((a, b) => key(a).localeCompare(key(b), "en", { sensitivity: "base" }));
  return { ok: true, value: repositories };
}

/**
 * Ruleset rules that never get in the way of a publish: it updates a branch that
 * already exists, with one new commit on top, without force.
 */
const HARMLESS_RULES = new Set([
  "creation",
  "deletion",
  "non_fast_forward",
  "required_linear_history",
]);

/** Older branch protection. Rulesets are checked separately. */
const BRANCH_PROTECTION_QUERY = `query($owner: String!, $name: String!, $ref: String!) {
  repository(owner: $owner, name: $name) {
    ref(qualifiedName: $ref) {
      refUpdateRule {
        requiredApprovingReviewCount
        requiredStatusCheckContexts
        requiresCodeOwnerReviews
        requiresConversationResolution
        requiresSignatures
        viewerCanPush
      }
    }
  }
}`;

interface RefUpdateRule {
  requiredApprovingReviewCount: number | null;
  requiredStatusCheckContexts: (string | null)[] | null;
  requiresCodeOwnerReviews: boolean;
  requiresConversationResolution: boolean;
  requiresSignatures: boolean;
  viewerCanPush: boolean;
}

interface RulesetRule {
  type: string;
  parameters?: {
    required_approving_review_count?: number;
    require_code_owner_review?: boolean;
    required_review_thread_resolution?: boolean;
    require_last_push_approval?: boolean;
  };
}

/** A pull request Wordwell can open and merge at once: no approvals, nothing to wait for. */
function pullRequestNeedsNobody({ parameters = {} }: RulesetRule): boolean {
  return (
    parameters.required_approving_review_count === 0 &&
    !parameters.require_code_owner_review &&
    !parameters.required_review_thread_resolution &&
    !parameters.require_last_push_approval
  );
}

/** What the older protection allows, or null if it stops both ways of publishing. */
function protectionAllows(rule: RefUpdateRule, access: Access): Publishing | null {
  if (
    (rule.requiredStatusCheckContexts?.length ?? 0) > 0 ||
    rule.requiresCodeOwnerReviews ||
    rule.requiresConversationResolution ||
    rule.requiresSignatures
  ) {
    return null;
  }
  // A count, even 0, means changes must go through a pull request. Only 0 can
  // be merged at once. Whether the person may merge is left to the publish,
  // which explains a refusal to the owner (spec section 4.3).
  if (rule.requiredApprovingReviewCount !== null) {
    return rule.requiredApprovingReviewCount === 0 ? "pull-request" : null;
  }
  // Only meaningful for someone who could otherwise write. A reader can never
  // push, whatever the rules are.
  return access === "write" && !rule.viewerCanPush ? null : "direct";
}

/**
 * How Wordwell can publish to the repository's default branch, or null if its
 * rules stop both ways (spec section 3.3). Both calls work for people who are
 * not administrators. Any rule not known to be harmless stops publishing.
 */
export async function publishingAllowed(
  github: GitHubApi,
  repository: Repository,
): Promise<ApiResult<Publishing | null>> {
  const { owner, name, defaultBranch } = repository;
  const repo = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const rules = await allPages(
    github,
    `${repo}/rules/branches/${encodeURIComponent(defaultBranch)}`,
    (body: RulesetRule[]) => body,
  );
  if (!rules.ok) return rules;
  let publishing: Publishing = "direct";
  for (const rule of rules.value) {
    if (rule.type === "pull_request" && pullRequestNeedsNobody(rule)) publishing = "pull-request";
    else if (!HARMLESS_RULES.has(rule.type)) return { ok: true, value: null };
  }

  const protection = await github.graphql<{
    repository: { ref: { refUpdateRule: RefUpdateRule | null } | null } | null;
  }>(BRANCH_PROTECTION_QUERY, { owner, name, ref: `refs/heads/${defaultBranch}` });
  if (!protection.ok) return protection;
  if (!protection.value.repository) return { ok: false, reason: "gone" };
  const rule = protection.value.repository.ref?.refUpdateRule;
  if (!rule) return { ok: true, value: publishing };
  const older = protectionAllows(rule, repository.access);
  if (older === null) return { ok: true, value: null };
  return { ok: true, value: older === "pull-request" ? older : publishing };
}

/** The plain-language answer for a GitHub call that did not work. */
export async function apiProblemResponse(
  reason: ApiProblem,
  context: SignedInContext,
): Promise<Response> {
  switch (reason) {
    case "signed_out": {
      // GitHub no longer accepts this sign-in, for example because the person
      // removed the app's access. Waiting for the session to expire would
      // leave them stuck.
      await context.session.end();
      const response = problem("signed_out");
      clearCookie(response, SESSION_COOKIE);
      return response;
    }
    case "rate_limited":
      return problem("github_rate_limited");
    case "over_budget":
      log("repository_list_too_large");
      return problem("too_many_repositories");
    case "gone":
    case "unavailable":
      return problem("github_unavailable");
  }
}

/** What one rules check costs at most, in requests to GitHub, when the rules fit one page. */
const CHECK_COST = 2;

/**
 * Runs the rules check on the unchecked repositories in `list` that `include`
 * picks, as far as this request's GitHub budget allows. Updates `list` in place
 * and drops repositories GitHub says the person can no longer open. `pending`
 * is true when some are left for the next request.
 */
async function checkRules(
  context: SignedInContext,
  list: Repository[],
  include: (r: Repository) => boolean = () => true,
): Promise<{ pending: boolean } | Response> {
  for (const repository of list.filter((r) => r.status === "unchecked" && include(r))) {
    if (context.github.remaining < CHECK_COST) return { pending: true };
    const allowed = await publishingAllowed(context.github, repository);
    if (allowed.ok) {
      repository.status = allowed.value ? "usable" : "unusable";
      if (allowed.value) repository.publishing = allowed.value;
    } else if (allowed.reason === "gone") {
      list.splice(list.indexOf(repository), 1);
    } else if (allowed.reason === "over_budget") {
      return { pending: true };
    } else {
      return apiProblemResponse(allowed.reason, context);
    }
  }
  return { pending: false };
}

/**
 * The person's usable repositories. `refresh` fetches the list from GitHub
 * again; otherwise the list kept with the session is used, and a new session
 * fetches it first. Rules checks left over from an earlier request continue.
 */
async function listRepositories(context: SignedInContext, refresh: boolean): Promise<Response> {
  const list = await loadRepositories(context, refresh);
  if (list instanceof Response) return list;
  const checked = await checkRules(context, list);
  await context.session.saveRepositories(list);
  if (checked instanceof Response) return checked;
  return Response.json({
    repositories: list.filter((r) => r.status === "usable").map(view),
    // The web app asks again until this is false.
    checking: checked.pending,
  });
}

async function loadRepositories(
  context: SignedInContext,
  refresh: boolean,
): Promise<Repository[] | Response> {
  const stored = refresh ? null : await context.session.repositories();
  if (stored) return stored;
  const fetched = await fetchRepositories(context.github);
  if (!fetched.ok) return apiProblemResponse(fetched.reason, context);
  return fetched.value;
}

/**
 * Where GitHub sends the person after they add repositories to Wordwell (the
 * GitHub App's Setup URL). GitHub's installation number is not trusted: it must
 * be one of this person's own, from GitHub's answer to their own token. The web
 * app refreshes the list first.
 */
async function addedRepositories(context: SignedInContext): Promise<Response> {
  const id = context.url.searchParams.get("installation_id") ?? "";
  if (!/^\d{1,15}$/.test(id)) return problem("installation_not_found");
  const list = await loadRepositories(context, false);
  if (list instanceof Response) return list;
  const inInstallation = (r: Repository) => r.installationId === Number(id);
  if (!list.some(inInstallation)) return problem("installation_not_found");

  const checked = await checkRules(context, list, inInstallation);
  await context.session.saveRepositories(list);
  if (checked instanceof Response) return checked;
  const added = list.filter(inInstallation);
  return Response.json({
    added: added.filter((r) => r.status === "usable").map(view),
    unusable: added
      .filter((r) => r.status === "unusable")
      .map(({ owner, name, installationUrl }) => ({ owner, name, removeUrl: installationUrl })),
    checking: checked.pending,
  });
}

/**
 * The shared check that every repository route goes through, in the router. The
 * repository must be in the person's list and usable, and `needs: "write"` also
 * requires write access. No GitHub call is made for a repository that is not in
 * the list.
 */
export async function openRepository(
  context: SignedInContext,
  needs: Access,
): Promise<Repository | Response> {
  const asked = (context.url.searchParams.get("repository") ?? "").toLowerCase();
  const list = await loadRepositories(context, false);
  if (list instanceof Response) return list;
  const isAsked = (r: Repository) => `${r.owner}/${r.name}`.toLowerCase() === asked;
  const repository = list.find(isAsked);
  if (!repository) return problem("repository_not_found");

  if (repository.status === "unchecked") {
    const checked = await checkRules(context, list, isAsked);
    await context.session.saveRepositories(list);
    if (checked instanceof Response) return checked;
    if (!list.includes(repository)) return problem("repository_not_found");
  }
  if (repository.status === "unusable") return problem("repository_unusable");
  if (needs === "write" && repository.access !== "write") return problem("read_only");
  return repository;
}

export const repositoryRoutes: Route[] = [
  {
    method: "GET",
    path: "/api/repositories",
    access: "signed-in",
    handle: (context) => listRepositories(context, false),
  },
  {
    method: "POST",
    path: "/api/repositories/refresh",
    access: "signed-in",
    handle: (context) => listRepositories(context, true),
  },
  {
    method: "GET",
    path: "/api/repositories/added",
    access: "signed-in",
    handle: addedRepositories,
  },
  {
    method: "GET",
    path: "/api/repository",
    access: "repository",
    needs: "read",
    handle: ({ repository }) => Response.json({ repository: view(repository) }),
  },
];
