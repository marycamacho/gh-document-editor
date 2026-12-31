/** GitHub's sign-in endpoints: approve, exchange, renew, and who is this. */
import { log } from "./log";

const TIMEOUT_MS = 10_000;

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  /** Milliseconds since 1970. */
  accessExpiresAt: number;
}

export interface Person {
  id: number;
  login: string;
  name: string;
}

export interface AppCredentials {
  clientId: string;
  clientSecret: string;
}

/**
 * `refused`: GitHub answered no, and asking again will not help.
 * `unavailable`: no usable answer. The same request may work later.
 */
export type Result<T> = { ok: true; value: T } | { ok: false; reason: "refused" | "unavailable" };

export function approvalUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL("https://github.com/login/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    state: opts.state,
    code_challenge: opts.codeChallenge,
    code_challenge_method: "S256",
    // Asks for an expiring token for this sign-in even when the GitHub App as
    // a whole does not use them. The desktop app shares the registration and
    // cannot renew tokens, so the app-wide setting has to stay off until the
    // desktop app is retired.
    scope: "offline_access",
  }).toString();
  return url.toString();
}

async function requestTokens(params: Record<string, string>): Promise<Result<Tokens>> {
  let status: number;
  let body: Record<string, unknown>;
  const askedAt = Date.now();
  try {
    const response = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "User-Agent": "wordwell" },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    body = await response.json();
  } catch {
    log("github_unreachable");
    return { ok: false, reason: "unavailable" };
  }

  // GitHub reports most sign-in errors with status 200 and an `error` field.
  if (typeof body.error === "string") {
    log("github_sign_in_refused", { status, code: body.error });
    // Only these two say anything about this person's sign-in. The rest are
    // about our own settings, and must not cost anyone their session.
    const personal = body.error === "bad_refresh_token" || body.error === "bad_verification_code";
    return { ok: false, reason: personal ? "refused" : "unavailable" };
  }
  const { access_token, refresh_token, expires_in } = body;
  if (typeof access_token !== "string") {
    log("github_unreachable", { status });
    return { ok: false, reason: "unavailable" };
  }
  if (typeof refresh_token !== "string" || typeof expires_in !== "number") {
    log("github_token_does_not_expire", { status });
    return { ok: false, reason: "unavailable" };
  }
  return {
    ok: true,
    value: {
      accessToken: access_token,
      refreshToken: refresh_token,
      accessExpiresAt: askedAt + expires_in * 1000,
    },
  };
}

export function exchangeCode(
  app: AppCredentials,
  opts: { code: string; codeVerifier: string; redirectUri: string },
): Promise<Result<Tokens>> {
  return requestTokens({
    client_id: app.clientId,
    client_secret: app.clientSecret,
    code: opts.code,
    code_verifier: opts.codeVerifier,
    redirect_uri: opts.redirectUri,
  });
}

export function renewTokens(app: AppCredentials, refreshToken: string): Promise<Result<Tokens>> {
  return requestTokens({
    client_id: app.clientId,
    client_secret: app.clientSecret,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
}

export async function fetchPerson(accessToken: string): Promise<Result<Person>> {
  try {
    const response = await fetch("https://api.github.com/user", {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${accessToken}`,
        "User-Agent": "wordwell",
        "X-GitHub-Api-Version": "2026-03-10",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      log("github_unreachable", { status: response.status });
      return { ok: false, reason: response.status === 401 ? "refused" : "unavailable" };
    }
    const body: { id: number; login: string; name: string | null } = await response.json();
    return { ok: true, value: { id: body.id, login: body.login, name: body.name || body.login } };
  } catch {
    log("github_unreachable");
    return { ok: false, reason: "unavailable" };
  }
}
