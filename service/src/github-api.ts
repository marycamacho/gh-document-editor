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
 * `gone`: the repository does not exist, or this person can no longer open it.
 * `rate_limited`: GitHub asked us to slow down.
 * `over_budget`: answering would take more requests than one request allows.
 * `unavailable`: no usable answer. The same request may work later.
 */
export type ApiProblem = "signed_out" | "gone" | "rate_limited" | "over_budget" | "unavailable";
export type ApiResult<T> = { ok: true; value: T } | { ok: false; reason: ApiProblem };

export function apiHeaders(accessToken: string): HeadersInit {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${accessToken}`,
    "User-Agent": "wordwell",
    "X-GitHub-Api-Version": "2026-03-10",
  };
}

function isRateLimited(response: Response): boolean {
  if (response.status === 429) return true;
  return (
    response.status === 403 &&
    (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after"))
  );
}

function problemFor(response: Response): ApiProblem {
  if (response.status === 401) return "signed_out";
  if (isRateLimited(response)) return "rate_limited";
  if (response.status === 403 || response.status === 404) return "gone";
  return "unavailable";
}

/** One instance for each request to the service, so the budget covers all its calls. */
export class GitHubApi {
  private left = REQUEST_BUDGET;

  constructor(private readonly accessToken: string) {}

  /** Requests this request to the service can still make. */
  get remaining(): number {
    return this.left;
  }

  /** `path` starts with a slash and is built from values GitHub gave us. */
  get<T>(path: string): Promise<ApiResult<T>> {
    return this.call<T>(path, { method: "GET" });
  }

  /** GitHub's GraphQL API. Errors in the answer count as no usable answer. */
  async graphql<T>(query: string, variables: Record<string, string>): Promise<ApiResult<T>> {
    const result = await this.call<{ data?: T; errors?: { type?: string }[] }>("/graphql", {
      method: "POST",
      body: JSON.stringify({ query, variables }),
    });
    if (!result.ok) return result;
    const { data, errors } = result.value;
    if (errors?.some((e) => e.type === "NOT_FOUND")) return { ok: false, reason: "gone" };
    if (errors?.length || data === undefined) {
      log("github_unreachable", { code: errors?.[0]?.type });
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, value: data };
  }

  private async call<T>(path: string, init: RequestInit): Promise<ApiResult<T>> {
    if (this.left <= 0) return { ok: false, reason: "over_budget" };
    this.left--;
    let response: Response;
    try {
      response = await fetch(API + path, {
        ...init,
        headers: apiHeaders(this.accessToken),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      log("github_unreachable");
      return { ok: false, reason: "unavailable" };
    }
    if (!response.ok) {
      const reason = problemFor(response);
      log(reason === "rate_limited" ? "github_rate_limited" : "github_unreachable", {
        status: response.status,
      });
      return { ok: false, reason };
    }
    try {
      return { ok: true, value: (await response.json()) as T };
    } catch {
      log("github_unreachable", { status: response.status });
      return { ok: false, reason: "unavailable" };
    }
  }
}
