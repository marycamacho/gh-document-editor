/**
 * Calls to api.github.com with the signed-in person's own token, so the service
 * can never see more than GitHub would show that person.
 */
import { log } from "./log";

const TIMEOUT_MS = 10_000;
const API = "https://api.github.com";

/**
 * Cloudflare's free plan allows 50 outside requests for each request. A token
 * renewal may already have used one, so each request to the service stays
 * well under that.
 */
export const REQUEST_BUDGET = 40;

/**
 * `signed_out`: GitHub no longer accepts the token.
 * `gone`: 404. The repository does not exist, or this person can no longer open it.
 * `conflict`: 409. For a list of files, the repository is empty.
 * `refused`: 405 or 422. GitHub understood the request and will not do it.
 * `plan_required`: 403 because the feature needs a paid GitHub plan, for example
 *   rulesets on a private repository of a free account.
 * `forbidden`: any other 403. Says nothing about whether the repository exists.
 * `rate_limited`: GitHub asked us to slow down.
 * `over_budget`: answering would take more requests than one request allows.
 * `unavailable`: no usable answer. The same request may work later.
 */
export type ApiProblem =
  | "signed_out"
  | "gone"
  | "conflict"
  | "refused"
  | "plan_required"
  | "forbidden"
  | "rate_limited"
  | "over_budget"
  | "unavailable";
/** `message` is GitHub's own explanation. It is never logged. */
export type ApiFailure = { ok: false; reason: ApiProblem; message?: string };
export type ApiResult<T> = { ok: true; value: T } | ApiFailure;

const JSON_FORMAT = "application/vnd.github+json";
/** A file exactly as it is stored. The default format has no content for files over 1 MB. */
const RAW_FORMAT = "application/vnd.github.raw+json";

export function apiHeaders(accessToken: string, format = JSON_FORMAT): Record<string, string> {
  return {
    Accept: format,
    Authorization: `Bearer ${accessToken}`,
    "User-Agent": "wordwell",
    "X-GitHub-Api-Version": "2026-03-10",
  };
}

/** GitHub's message in an error answer, or "" if there is none. */
async function errorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    const message = (body as { message?: unknown } | null)?.message;
    return typeof message === "string" ? message : "";
  } catch {
    return "";
  }
}

const outOfRequests = (response: Response) =>
  response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after");

function reasonFor(response: Response, message: string): ApiProblem {
  if (response.status === 401) return "signed_out";
  if (response.status === 429) return "rate_limited";
  if (response.status === 404) return "gone";
  if (response.status === 409) return "conflict";
  if (response.status === 405 || response.status === 422) return "refused";
  if (response.status !== 403) return "unavailable";
  if (outOfRequests(response)) return "rate_limited";
  // A secondary rate limit can come without either header.
  if (/rate limit/i.test(message)) return "rate_limited";
  if (/upgrade to github pro|make this repository public/i.test(message)) return "plan_required";
  return "forbidden";
}

/** One instance for each request to the service, so the budget covers all its calls. */
export class GitHubApi {
  private left = REQUEST_BUDGET;
  /** Whether GitHub's last answer said no requests are left. */
  private lastOutOfRequests = false;

  constructor(private readonly accessToken: string) {}

  /** Requests this request to the service can still make. */
  get remaining(): number {
    return this.left;
  }

  /** `path` starts with a slash and is built from values GitHub gave us. */
  get<T>(path: string): Promise<ApiResult<T>> {
    return this.call<T>(path, { method: "GET" });
  }

  /**
   * A file's content, as a stream that is passed on without being read here. The
   * time limit covers GitHub's answer starting, not a slow phone receiving it.
   * `mayBeFolder`: the address can also be a folder's, which then counts as gone.
   */
  async raw(path: string, mayBeFolder: boolean): Promise<ApiResult<ReadableStream | null>> {
    const result = await this.start(path, { headers: apiHeaders(this.accessToken, RAW_FORMAT) });
    if (!result.ok) return result;
    // For a folder, GitHub ignores the raw format and answers with a list.
    const isFile = result.value.headers.get("Content-Type")?.startsWith("application/vnd.github.raw");
    return isFile || !mayBeFolder ? { ok: true, value: result.value.body } : { ok: false, reason: "gone" };
  }

  /** GitHub's JSON answer, as a stream that is passed on without being read here. */
  async passOn(path: string): Promise<ApiResult<ReadableStream | null>> {
    const result = await this.start(path, { headers: apiHeaders(this.accessToken) });
    return result.ok ? { ok: true, value: result.value.body } : result;
  }

  /** The same for a GraphQL query. The answer can hold errors, which are not noticed here. */
  async passOnGraphql(
    query: string,
    variables: Record<string, string>,
  ): Promise<ApiResult<ReadableStream | null>> {
    const result = await this.start("/graphql", {
      method: "POST",
      headers: apiHeaders(this.accessToken),
      body: JSON.stringify({ query, variables }),
    });
    return result.ok ? { ok: true, value: result.value.body } : result;
  }

  /** A change. GitHub answers some of them with nothing, and then `value` is undefined. */
  change<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) {
    return this.call<T>(path, { method, body: body === undefined ? null : JSON.stringify(body) });
  }

  /** GitHub's GraphQL API. Errors in the answer count as no usable answer. */
  async graphql<T>(query: string, variables: Record<string, string>): Promise<ApiResult<T>> {
    const result = await this.call<{ data?: T; errors?: { type?: string }[] }>("/graphql", {
      method: "POST",
      body: JSON.stringify({ query, variables }),
    });
    if (!result.ok) return result;
    const { data, errors } = result.value;
    // GitHub's GraphQL API reports its rate limit with status 200, an error, and
    // no requests left. An answer with data and no error is still good.
    if (
      errors?.length &&
      (this.lastOutOfRequests || errors.some((e) => e.type === "RATE_LIMITED"))
    ) {
      log("github_rate_limited");
      return { ok: false, reason: "rate_limited" };
    }
    if (errors?.some((e) => e.type === "NOT_FOUND")) return { ok: false, reason: "gone" };
    if (errors?.length || data === undefined) {
      log("github_unreachable", { code: errors?.[0]?.type });
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, value: data };
  }

  private async call<T>(path: string, init: RequestInit): Promise<ApiResult<T>> {
    const result = await this.send(path, {
      ...init,
      headers: apiHeaders(this.accessToken),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!result.ok) return result;
    try {
      const value: unknown = result.value.status === 204 ? undefined : await result.value.json();
      return { ok: true, value: value as T };
    } catch {
      log("github_unreachable", { status: result.value.status });
      return { ok: false, reason: "unavailable" };
    }
  }

  /** Sends a request whose answer is passed on. The time limit covers only its start. */
  private async start(path: string, init: RequestInit): Promise<ApiResult<Response>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const result = await this.send(path, { ...init, signal: controller.signal });
    clearTimeout(timer);
    return result;
  }

  private async send(path: string, init: RequestInit): Promise<ApiResult<Response>> {
    if (this.left <= 0) return { ok: false, reason: "over_budget" };
    this.left--;
    let response: Response;
    try {
      response = await fetch(API + path, init);
    } catch {
      log("github_unreachable");
      return { ok: false, reason: "unavailable" };
    }
    this.lastOutOfRequests = outOfRequests(response);
    if (!response.ok) {
      const message = await errorMessage(response);
      const reason = reasonFor(response, message);
      // Something missing, empty or refused is an ordinary answer, not trouble with GitHub.
      if (reason !== "gone" && reason !== "conflict" && reason !== "refused") {
        log(reason === "rate_limited" ? "github_rate_limited" : "github_unreachable", {
          status: response.status,
        });
      }
      return { ok: false, reason, message };
    }
    return { ok: true, value: response };
  }
}
