/**
 * The repository list, adding a repository, the rules check, and the shared
 * check that a repository is in the person's list (spec sections 3.1 to 3.3
 * and 5.4).
 */
import type {
  Access,
  AddedAnswer,
  CanPublishAnswer,
  Refusal,
  RepositoriesAnswer,
  RepositoryView,
} from "../../shared/api";
import type { ApiProblem, ApiResult, GitHubApi } from "./github-api";
import { clearCookie, problem, SESSION_COOKIE } from "./http";
import { log } from "./log";
import type { RepositoryContext, Route, SignedInContext } from "./router";

/**
 * `unchecked` until the rules check has run for this repository.
 * `failed` when GitHub gave no usable answer for it. It is not listed or opened,
 * and it is tried again on Refresh or when someone opens it.
 */
export type RepositoryStatus = "unchecked" | "usable" | "unusable" | "failed";
/** How a publish reaches the default branch (spec section 3.3). */
export type Publishing = "direct" | "pull-request";
/** The ways GitHub can merge a pull request. */
export type MergeMethod = "squash" | "rebase" | "merge";

export interface Repository {
  /** GitHub's number for it, which stays the same when it is renamed. */
  id: number;
  owner: string;
  name: string;
  defaultBranch: string;
  access: Access;
  status: RepositoryStatus;
  /** Set once the rules check finds the repository usable. */
  publishing?: Publishing;
  /** The merge methods its rules allow. The repository's own settings can allow fewer. */
  mergeMethods?: MergeMethod[];
  /** The GitHub App installation that gives Wordwell access to it. */
  installationId: number;
  /** Where its owner or an admin can remove Wordwell from it on GitHub. */
  installationUrl: string;
  /**
   * New since an earlier list, and not yet reported after adding on GitHub.
   * Stays set across Refreshes until the report, so a slow-down in between
   * cannot lose the news that a repository cannot be used.
   */
  unreported?: boolean;
}

/** The list kept with a session. */
export interface RepositoryList {
  /** New for each fetch from GitHub, so results from an older list are never saved over it. */
  version: string;
  repositories: Repository[];
  /** Some installations could not be read, so some repositories may be missing. */
  incomplete: boolean;
  /**
   * Whether this list replaced an earlier one in the session. Without one,
   * Wordwell cannot tell which repositories are new.
   */
  hadEarlier: boolean;
}

/** What the web app receives. The status and the default branch stay on the service. */
export const view = ({ owner, name, access }: Repository): RepositoryView => ({ owner, name, access });
const key = (r: { owner: string; name: string }) => `${r.owner}/${r.name}`.toLowerCase();

/** The repository's address in GitHub's API. */
export const repositoryPath = ({ owner, name }: Repository) =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

const PAGE_SIZE = 100;

interface GitHubInstallation {
  id: number;
  account: { login: string } | null;
  target_type: string;
}

interface GitHubRepo {
  id: number;
  name: string;
  owner: { login: string; type?: string };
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

/** Problems that stop the whole request. Anything else affects one item only. */
const stopsRequest = (reason: ApiProblem) =>
  reason === "signed_out" || reason === "rate_limited" || reason === "over_budget";

/**
 * The repositories that have the GitHub App installed and that this person can
 * open. An installation GitHub will not list is left out, and the list is
 * marked incomplete, so one broken installation does not hide the rest.
 */
export async function fetchRepositories(
  github: GitHubApi,
): Promise<ApiResult<{ repositories: Repository[]; incomplete: boolean }>> {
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
  let incomplete = false;
  for (const [i, result] of perInstallation.entries()) {
    if (!result.ok) {
      if (stopsRequest(result.reason)) return result;
      incomplete = true;
      continue;
    }
    const installation = installations.value[i]!;
    for (const repo of result.value) {
      repositories.push({
        id: repo.id,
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
  repositories.sort((a, b) => key(a).localeCompare(key(b), "en"));
  return { ok: true, value: { repositories, incomplete } };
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

/** Settings of a `pull_request` rule that never make Wordwell wait for anyone. */
const HARMLESS_PULL_REQUEST_SETTINGS = new Set([
  "allowed_merge_methods",
  "dismiss_stale_reviews_on_push",
  "dismissal_restriction",
  // Applies only when approvals are required, which is refused anyway.
  "require_extra_approval_for_unattributed_changes",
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
        requiresLinearHistory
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
  requiresLinearHistory: boolean;
  requiresSignatures: boolean;
  viewerCanPush: boolean;
}

interface RulesetRule {
  type: string;
  parameters?: Record<string, unknown>;
}

/** What the rules allow: how to publish, and whether this person may only read. */
export interface Allowed {
  publishing: Publishing;
  mergeMethods: MergeMethod[];
  readOnly: boolean;
}

const noApprovalsFrom = (reviewers: unknown) =>
  Array.isArray(reviewers) &&
  reviewers.every((r) => (r as { minimum_approvals?: unknown } | null)?.minimum_approvals === 0);

/**
 * A pull request Wordwell can open and merge at once: no approvals from anyone,
 * nothing to wait for. A setting Wordwell does not know counts as waiting.
 */
function pullRequestNeedsNobody({ parameters = {} }: RulesetRule): boolean {
  if (parameters.required_approving_review_count !== 0) return false;
  return Object.entries(parameters).every(([setting, value]) => {
    switch (setting) {
      case "required_approving_review_count":
        return true;
      case "require_code_owner_review":
      case "required_review_thread_resolution":
      case "require_last_push_approval":
        return value === false;
      case "required_reviewers":
        return noApprovalsFrom(value);
      default:
        return HARMLESS_PULL_REQUEST_SETTINGS.has(setting);
    }
  });
}

/** What the older protection allows, or null if it stops both ways of publishing. */
function protectionAllows(
  rule: RefUpdateRule,
  access: Access,
): Omit<Allowed, "mergeMethods"> | null {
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
  // which explains a refusal to an owner or admin (spec section 4.3).
  if (rule.requiredApprovingReviewCount !== null) {
    return rule.requiredApprovingReviewCount === 0
      ? { publishing: "pull-request", readOnly: false }
      : null;
  }
  // The protection can limit who may publish. Someone who may not can still
  // read. A reader can never push, whatever the rules are.
  return { publishing: "direct", readOnly: access === "write" && !rule.viewerCanPush };
}

/**
 * How Wordwell can publish to the repository's default branch, or null if its
 * rules stop both ways (spec section 3.3). Both calls work for people who are
 * not administrators. Any rule not known to be harmless stops publishing.
 */
export async function publishingAllowed(
  github: GitHubApi,
  repository: Repository,
): Promise<ApiResult<Allowed | null>> {
  const { owner, name, defaultBranch } = repository;
  const rules = await allPages(
    github,
    `${repositoryPath(repository)}/rules/branches/${encodeURIComponent(defaultBranch)}`,
    (body: RulesetRule[]) => body,
  );
  // Rulesets on a private repository need a paid GitHub plan. Without one it
  // has none, and only the older protection can apply.
  if (!rules.ok && rules.reason !== "plan_required") return rules;
  let publishing: Publishing = "direct";
  // Squash first: it adds one change to the branch for each publish.
  let mergeMethods: MergeMethod[] = ["squash", "rebase", "merge"];
  const needsLinearHistory = () => (mergeMethods = mergeMethods.filter((m) => m !== "merge"));
  for (const rule of rules.ok ? rules.value : []) {
    if (rule.type === "required_linear_history") needsLinearHistory();
    if (rule.type === "pull_request" && pullRequestNeedsNobody(rule)) {
      publishing = "pull-request";
      const allowed = rule.parameters?.allowed_merge_methods;
      if (Array.isArray(allowed)) mergeMethods = mergeMethods.filter((m) => allowed.includes(m));
    } else if (!HARMLESS_RULES.has(rule.type)) return { ok: true, value: null };
  }

  const protection = await github.graphql<{
    repository: { ref: { refUpdateRule: RefUpdateRule | null } | null } | null;
  }>(BRANCH_PROTECTION_QUERY, { owner, name, ref: `refs/heads/${defaultBranch}` });
  if (!protection.ok) return protection;
  if (!protection.value.repository) return { ok: false, reason: "gone" };
  const rule = protection.value.repository.ref?.refUpdateRule;
  if (!rule) return { ok: true, value: { publishing, mergeMethods, readOnly: false } };
  if (rule.requiresLinearHistory) needsLinearHistory();
  const older = protectionAllows(rule, repository.access);
  if (!older) return { ok: true, value: null };
  return {
    ok: true,
    value: {
      publishing: older.publishing === "pull-request" ? older.publishing : publishing,
      mergeMethods,
      readOnly: older.readOnly,
    },
  };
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
    case "conflict":
    case "refused":
    case "plan_required":
    case "forbidden":
    case "unavailable":
      return problem("github_unavailable");
  }
}

/** What one rules check costs at most, in requests to GitHub, when the rules fit one page. */
const CHECK_COST = 2;

/**
 * Each unanswered call can wait 10 seconds. After this many in a row, GitHub is
 * taken to be having trouble and the rest are marked failed, so one request
 * stays short and the asking still ends.
 */
const UNAVAILABLE_IN_A_ROW = 3;

/**
 * Runs the rules check on the unchecked repositories in `list` that `include`
 * picks, as far as this request's GitHub budget allows. Updates `list` in place.
 * A repository GitHub says the person can no longer open is dropped. One GitHub
 * gives no usable answer for is marked `failed`, and the rest carry on.
 * `pending` is true when some are left for the next request.
 */
async function checkRules(
  context: SignedInContext,
  list: Repository[],
  include: (r: Repository) => boolean = () => true,
): Promise<{ pending: boolean } | Response> {
  const toCheck = list.filter((r) => r.status === "unchecked" && include(r));
  let unavailableInARow = 0;
  for (const repository of toCheck) {
    if (unavailableInARow >= UNAVAILABLE_IN_A_ROW) {
      repository.status = "failed";
      continue;
    }
    if (context.github.remaining < CHECK_COST) return { pending: true };
    const allowed = await publishingAllowed(context.github, repository);
    unavailableInARow = !allowed.ok && allowed.reason === "unavailable" ? unavailableInARow + 1 : 0;
    if (allowed.ok) {
      repository.status = allowed.value ? "usable" : "unusable";
      if (allowed.value) {
        repository.publishing = allowed.value.publishing;
        repository.mergeMethods = allowed.value.mergeMethods;
        if (allowed.value.readOnly) repository.access = "read";
      }
    } else if (allowed.reason === "gone") {
      list.splice(list.indexOf(repository), 1);
    } else if (allowed.reason === "over_budget") {
      return { pending: true };
    } else if (stopsRequest(allowed.reason)) {
      return apiProblemResponse(allowed.reason, context);
    } else {
      repository.status = "failed";
    }
  }
  return { pending: false };
}

interface Loaded {
  list: RepositoryList;
  /** Fetched from GitHub in this request, rather than read from the session. */
  fresh: boolean;
}

/**
 * The list kept with the session, or a new one from GitHub when `refresh` is
 * set or there is none. A new list is saved straight away, so of two Refreshes
 * the one that fetched last wins, and neither's later checks can undo it.
 */
async function loadList(context: SignedInContext, refresh: boolean): Promise<Loaded | Response> {
  const stored = await context.session.repositoryList();
  // A list kept before repositories had their number is fetched again.
  const complete = stored?.repositories.every((r) => r.id !== undefined);
  if (stored && complete && !refresh) return { list: stored, fresh: false };
  const fetched = await fetchRepositories(context.github);
  if (!fetched.ok) return apiProblemResponse(fetched.reason, context);
  const earlier = new Map(stored?.repositories.map((r) => [key(r), r]));
  for (const repository of fetched.value.repositories) {
    const previous = earlier.get(key(repository));
    repository.unreported = stored ? (previous ? previous.unreported === true : true) : false;
  }
  const list: RepositoryList = {
    version: crypto.randomUUID(),
    ...fetched.value,
    hadEarlier: stored !== null,
  };
  await context.session.saveRepositoryList(list, null);
  return { list, fresh: true };
}

/** Saves check results, only onto the list they came from, so a slow request cannot undo a newer Refresh. */
function saveList(context: SignedInContext, { list }: Loaded): Promise<void> {
  return context.session.saveRepositoryList(list, list.version);
}

/** Whether some repositories could not be listed or checked. */
const incomplete = (list: RepositoryList) =>
  list.incomplete || list.repositories.some((r) => r.status === "failed");

/**
 * The person's usable repositories. Rules checks left over from an earlier
 * request continue. `checking` tells the web app to ask again. Repositories
 * whose check failed are not tried again here, so the asking comes to an end.
 */
async function listRepositories(context: SignedInContext, refresh: boolean): Promise<Response> {
  const loaded = await loadList(context, refresh);
  if (loaded instanceof Response) return loaded;
  const { repositories } = loaded.list;
  const checked = await checkRules(context, repositories);
  await saveList(context, loaded);
  if (checked instanceof Response) return checked;
  return Response.json({
    repositories: repositories.filter((r) => r.status === "usable").map(view),
    checking: checked.pending,
    incomplete: incomplete(loaded.list),
  } satisfies RepositoriesAnswer);
}

/**
 * Where GitHub sends the person after they add repositories to Wordwell (the
 * GitHub App's Setup URL). GitHub's installation number is not trusted: it must
 * be one of this person's own, from GitHub's answer to their own token. The web
 * app refreshes the list first. Only repositories not yet reported are
 * reported, once their check is done. With no earlier list, `known` is false
 * and every repository in the installation is reported.
 */
async function addedRepositories(context: SignedInContext): Promise<Response> {
  const id = context.url.searchParams.get("installation_id") ?? "";
  if (!/^\d{1,15}$/.test(id)) return problem("installation_not_found");
  const loaded = await loadList(context, false);
  if (loaded instanceof Response) return loaded;
  const { repositories, hadEarlier } = loaded.list;
  const inInstallation = (r: Repository) => r.installationId === Number(id);
  if (!repositories.some(inInstallation)) return problem("installation_not_found");

  const checked = await checkRules(context, repositories, inInstallation);
  if (checked instanceof Response) {
    await saveList(context, loaded);
    return checked;
  }
  const fresh = repositories.filter((r) => inInstallation(r) && (!hadEarlier || r.unreported));
  // The web app shows the last answer, once checking is done. Only then are
  // these reported. Any whose check failed wait for a later report.
  if (!checked.pending) {
    for (const r of fresh)
      if (r.status === "usable" || r.status === "unusable") r.unreported = false;
  }
  await saveList(context, loaded);
  return Response.json({
    known: hadEarlier,
    added: fresh.filter((r) => r.status === "usable").map(view),
    unusable: fresh
      .filter((r) => r.status === "unusable")
      .map(({ owner, name, installationUrl }) => ({ owner, name, removeUrl: installationUrl })),
    checking: checked.pending,
    incomplete: fresh.some((r) => r.status === "failed"),
  } satisfies AddedAnswer);
}

/**
 * The shared check that every repository route goes through, in the router. The
 * repository must be in the person's list and usable, and `needs: "write"` also
 * requires write access. No GitHub call is made for a repository that is not in
 * the list. One that was never checked, or whose check failed, is checked now.
 */
export async function openRepository(
  context: SignedInContext,
  needs: Access,
): Promise<Repository | Response> {
  const asked = (context.url.searchParams.get("repository") ?? "").toLowerCase();
  const loaded = await loadList(context, false);
  if (loaded instanceof Response) return loaded;
  const { repositories } = loaded.list;
  const isAsked = (r: Repository) => key(r) === asked;
  const repository = repositories.find(isAsked);
  if (!repository) return problem("repository_not_found");

  if (repository.status === "unchecked" || repository.status === "failed") {
    repository.status = "unchecked";
    const checked = await checkRules(context, repositories, isAsked);
    await saveList(context, loaded);
    if (checked instanceof Response) return checked;
    if (!repositories.includes(repository)) return problem("repository_not_found");
  }
  // checkRules can leave it unchecked (out of budget) or failed.
  const { status } = repository as { status: RepositoryStatus };
  if (status === "unchecked" || status === "failed") return problem("repository_not_checked");
  if (status === "unusable") return problem("repository_unusable");
  if (needs === "write" && repository.access !== "write") return problem("read_only");
  return repository;
}

/**
 * GitHub answers 404 both for a file that is missing and for a repository the
 * person can no longer open. Asks which it is. Returns null when the repository
 * is still there and only the file is missing.
 */
export async function problemWithRepository(context: RepositoryContext): Promise<Response | null> {
  const { github, repository } = context;
  const found = await github.get<GitHubRepo>(repositoryPath(repository));
  if (found.ok) {
    // The default branch was renamed or changed. Refresh looks it up again and
    // checks the new branch's rules.
    return found.value.default_branch === repository.defaultBranch
      ? null
      : problem("repository_not_checked");
  }
  if (found.reason !== "gone") return apiProblemResponse(found.reason, context);
  await updateList(context, () => []);
  return problem("repository_not_found");
}

/** Replaces this repository in the person's list with what `change` returns for it. */
async function updateList(
  { session, repository }: RepositoryContext,
  change: (r: Repository) => Repository[],
): Promise<void> {
  const list = await session.repositoryList();
  if (!list) return;
  list.repositories = list.repositories.flatMap((r) =>
    key(r) === key(repository) ? change(r) : [r],
  );
  await session.saveRepositoryList(list, list.version);
}

export type PublishCheck =
  | { allowed: Allowed; ownerIs: Refusal["ownerIs"] }
  | { refusal: Omit<Refusal, "reason"> }
  | Response;

/**
 * Asks GitHub whether this person can publish to this repository now, and how.
 * Permissions and rules can change after the list was fetched (spec section 3.2).
 * The list is updated with the answer. A Response means GitHub did not say.
 */
export async function checkPublishing(context: RepositoryContext): Promise<PublishCheck> {
  const { github, repository } = context;
  const found = await github.get<GitHubRepo>(repositoryPath(repository));
  if (!found.ok && found.reason !== "gone") return apiProblemResponse(found.reason, context);
  const ownerIs =
    found.ok && found.value.owner.type === "Organization" ? "organization" : "person";
  const readOnly = async (cause: Refusal["cause"]): Promise<PublishCheck> => {
    await updateList(context, (r) => [{ ...r, access: "read" }]);
    return { refusal: { cause, ownerIs } };
  };
  if (!found.ok) return { refusal: { cause: "access", ownerIs } };
  if (found.value.archived) return readOnly("archived");
  if (!found.value.permissions?.push) return readOnly("access");

  const rules = await publishingAllowed(github, { ...repository, access: "write" });
  if (!rules.ok) return apiProblemResponse(rules.reason, context);
  const allowed = rules.value;
  // The next Refresh takes a repository with such rules off the list. Until
  // then the person can still read it.
  if (!allowed) return { refusal: { cause: "rules", ownerIs } };
  if (allowed.readOnly) return readOnly("access");
  const { publishing, mergeMethods } = allowed;
  await updateList(context, (r) => [{ ...r, access: "write", publishing, mergeMethods }]);
  return { allowed, ownerIs };
}

/** Asked when the person starts a change, before the editor opens. */
async function canPublish(context: RepositoryContext): Promise<Response> {
  if (context.repository.access === "read") {
    return Response.json({ canPublish: false } satisfies CanPublishAnswer);
  }
  const check = await checkPublishing(context);
  if (check instanceof Response) return check;
  return Response.json({ canPublish: "allowed" in check } satisfies CanPublishAnswer);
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
  {
    method: "GET",
    path: "/api/can-publish",
    access: "repository",
    needs: "read",
    handle: canPublish,
  },
];
