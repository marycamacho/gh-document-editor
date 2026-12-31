/**
 * Every request to the service comes through handleRequest(), which applies the
 * security rules in one place: rate limits, the forged-request checks and the
 * session check. A route cannot opt out of them by accident. A route that needs
 * no sign-in has to say so.
 */
import { sha256 } from "./crypto";
import { clearCookie, problem, readCookie, SESSION_COOKIE, setCookie } from "./http";
import { log } from "./log";
import type { Person } from "./github-auth";

export interface PublicContext {
  request: Request;
  url: URL;
  env: Env;
}

export interface SignedInContext extends PublicContext {
  person: Person;
  accessToken: string;
}

interface RouteBase {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
}
type Handler<Context> = (context: Context) => Response | Promise<Response>;
export type Route =
  | (RouteBase & { access: "public"; handle: Handler<PublicContext> })
  | (RouteBase & { access: "signed-in"; handle: Handler<SignedInContext> });

/** Sent by the web app on every change. Other sites cannot add it to a request. */
export const APP_HEADER = "X-Wordwell";

/** The stored name is a hash, so the store never holds a usable cookie value. */
export async function sessionFor(env: Env, sessionId: string) {
  return env.SESSIONS.getByName(await sha256(sessionId));
}

function isFromOurApp(request: Request, env: Env): boolean {
  return (
    request.headers.get("Origin") === env.APP_ORIGIN && request.headers.get(APP_HEADER) !== null
  );
}

async function runPublic(
  route: Extract<Route, { access: "public" }>,
  context: PublicContext,
): Promise<Response> {
  const visitor = context.request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await context.env.VISITOR_LIMIT.limit({ key: visitor });
  return success ? route.handle(context) : problem("too_many_requests");
}

async function runSignedIn(
  route: Extract<Route, { access: "signed-in" }>,
  context: PublicContext,
): Promise<Response> {
  const { env, request } = context;
  const sessionId = readCookie(request, SESSION_COOKIE);
  if (!sessionId) return problem("signed_out");

  const { success } = await env.SESSION_LIMIT.limit({ key: await sha256(sessionId) });
  if (!success) return problem("too_many_requests");

  const session = await (await sessionFor(env, sessionId)).open();
  if (session.status === "unavailable") return problem("github_unavailable");
  if (session.status === "signed-out") {
    const response = problem("signed_out");
    clearCookie(response, SESSION_COOKIE);
    return response;
  }

  const { person, accessToken } = session;
  const response = await route.handle({ ...context, person, accessToken });
  // Restart the browser's 30 days too, to match the session's.
  setCookie(response, SESSION_COOKIE, sessionId);
  return response;
}

async function dispatch(routes: readonly Route[], request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const route = routes.find((r) => r.method === request.method && r.path === url.pathname);
  if (!route) return problem("not_found");
  if (route.method !== "GET" && !isFromOurApp(request, env)) return problem("request_blocked");

  const context = { request, url, env };
  return route.access === "public" ? runPublic(route, context) : runSignedIn(route, context);
}

export async function handleRequest(
  routes: readonly Route[],
  request: Request,
  env: Env,
): Promise<Response> {
  let response: Response;
  try {
    response = await dispatch(routes, request, env);
  } catch {
    // The error itself is not logged: its text could contain request data.
    log("unexpected_error");
    response = problem("unexpected");
  }
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}
