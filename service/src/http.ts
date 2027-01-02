/** Response and cookie helpers shared by every route. */
import type { ProblemAnswer, ProblemCode, Refusal } from "../../shared/api";
import { SESSION_LIFETIME_MS } from "./session";
import { ATTEMPT_LIFETIME_MS } from "./sign-in-attempt";

// The __Host- prefix makes browsers insist on Secure, Path=/ and no Domain,
// so no other site, including a subdomain, can set or replace these.
export const SESSION_COOKIE = "__Host-wordwell";
export const ATTEMPT_COOKIE = "__Host-wordwell-sign-in";

const LIFETIME_MS = {
  [SESSION_COOKIE]: SESSION_LIFETIME_MS,
  [ATTEMPT_COOKIE]: ATTEMPT_LIFETIME_MS,
};
type CookieName = keyof typeof LIFETIME_MS;

function cookie(name: CookieName, value: string, maxAgeSeconds: number): string {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function setCookie(response: Response, name: CookieName, value: string): void {
  response.headers.append("Set-Cookie", cookie(name, value, LIFETIME_MS[name] / 1000));
}

export function clearCookie(response: Response, name: CookieName): void {
  response.headers.append("Set-Cookie", cookie(name, "", 0));
}

/** The identifier in a cookie, or null when it is missing or not one of ours. */
export function readCookie(request: Request, name: CookieName): string | null {
  for (const pair of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, value] = pair.trim().split("=", 2);
    if (key === name && value && /^[\w-]{43}$/.test(value)) return value;
  }
  return null;
}

const PROBLEMS: Record<ProblemCode, readonly [status: number, message: string]> = {
  not_found: [404, "That page or action does not exist."],
  request_blocked: [403, "This request was blocked. Reload the page and try again."],
  signed_out: [401, "You are signed out. Sign in to continue."],
  too_many_requests: [429, "That was a lot of requests at once. Try again in a minute."],
  github_rate_limited: [429, "GitHub is asking us to slow down. Try again in a minute."],
  github_unavailable: [503, "GitHub is not responding. Try again in a minute."],
  repository_not_found: [404, "You no longer have access to this repository."],
  repository_not_checked: [503, "This repository could not be checked. Tap Refresh to try again."],
  installation_not_found: [
    404,
    "Wordwell could not find the repositories you just added. Tap Refresh to see your list.",
  ],
  repository_unusable: [
    409,
    "This repository cannot be used with Wordwell because it has rules that prevent saving to it. Wordwell works with repositories that allow saving directly, or through pull requests that need no approvals and no checks.",
  ],
  read_only: [403, "You can read this repository, but you cannot change it."],
  too_many_repositories: [
    422,
    "You can open more repositories than Wordwell can list at once. Remove the Wordwell GitHub App from repositories you no longer use, then try again.",
  ],
  document_not_found: [
    404,
    "This document is no longer here. It may have been moved, renamed or deleted.",
  ],
  path_not_allowed: [400, "Wordwell cannot open this file. It opens markdown documents only."],
  text_not_readable: [400, "Wordwell could not read this text, so it was not saved."],
  document_changed: [
    409,
    "This document changed while you were editing, so your changes were not saved. They are still here, on this device.",
  ],
  document_moved: [
    409,
    "This document was moved, renamed or deleted while you were editing, so your changes were not saved. They are still here, on this device.",
  ],
  document_changed_not_deleted: [
    409,
    "This document changed after you opened it, so it was not deleted. Read the latest version first. You can delete it after that.",
  ],
  folder_name_taken: [
    409,
    "Something with this name is already in this folder. It can be a file that Wordwell does not show. Choose another name.",
  ],
  folder_not_found: [404, "This folder is no longer here. It may have been renamed or deleted."],
  folder_not_empty: [
    409,
    "This folder is not empty, so it was not deleted. It can hold files that Wordwell does not show.",
  ],
  repository_changed: [
    409,
    "Someone else saved something at the same moment, so nothing was changed. Try again.",
  ],
  name_taken: [409, "A document with this name is already in this folder. Choose another name."],
  publish_refused: [409, "Your changes could not be saved."],
  unexpected: [500, "Something went wrong on our side. Try again in a minute."],
};

export function problem(code: ProblemCode, refusal?: Refusal): Response {
  const [status, message] = PROBLEMS[code];
  return Response.json({ error: code, message, refusal } satisfies ProblemAnswer, { status });
}

/** What the web app sent, or null if it is not JSON. Nothing in it has been checked yet. */
export async function readJson<T>(request: Request): Promise<Partial<T> | null> {
  try {
    const body: unknown = await request.json();
    return typeof body === "object" && body !== null ? body : null;
  } catch {
    return null;
  }
}

export function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { Location: location } });
}
