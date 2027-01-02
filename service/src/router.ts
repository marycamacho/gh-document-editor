/**
 * Every request to the service comes through handleRequest(), which applies the
 * security rules in one place: rate limits, the forged-request checks and the
 * session check. A route cannot opt out of them by accident. A route that needs
 * no sign-in has to say so.
 */
import type { Access } from "../../shared/api";
import { sha256 } from "./crypto";
import { GitHubApi } from "./github-api";
import type { Person } from "./github-auth";
import { clearCookie, problem, readCookie, SESSION_COOKIE, setCookie } from "./http";
import { type Repository, openRepository } from "./repositories";
import { log } from "./log";

export interface PublicContext {
  request: Request;
  url: URL;
  env: Env;
}

export interface SignedInContext extends PublicContext {
  person: Person;
  accessToken: string;
  /** Calls GitHub with the person's own token. One for each request. */
  github: GitHubApi;
  session: Awaited<ReturnType<typeof sessionFor>>;
}

/** A repository that passed the shared check: in the person's list, and usable. */
export interface RepositoryContext extends SignedInContext {
  repository: Repository;
}

interface RouteBase {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
}
type Handler<Context> = (context: Context) => Response | Promise<Response>;
export type Route =
  | (RouteBase & { access: "public"; handle: Handler<PublicContext> })
  | (RouteBase & { access: "signed-in"; handle: Handler<SignedInContext> })
  | (RouteBase & { access: "repository"; needs: Access; handle: Handler<RepositoryContext> });
type SignedInRoute = Exclude<Route, { access: "public" }>;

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

/**
 * Where a request comes from, for the rate limits. One visitor can have a whole
 * block of IPv6 addresses, so those count by their first half.
 */
export function networkOf(request: Request): string {
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!address.includes(":")) return address;
  const [start = "", end] = address.split("::");
  const groups = start ? start.split(":") : [];
  if (end !== undefined) {
    const after = end ? end.split(":").length : 0;
    while (groups.length + after < 8) groups.push("0");
  }
  return groups.slice(0, 4).join(":");
}

async function runPublic(
  route: Extract<Route, { access: "public" }>,
  context: PublicContext,
): Promise<Response> {
  const { success } = await context.env.VISITOR_LIMIT.limit({ key: networkOf(context.request) });
  return success ? route.handle(context) : problem("too_many_requests");
}

async function runSignedIn(route: SignedInRoute, context: PublicContext): Promise<Response> {
  const { env, request } = context;
  const sessionId = readCookie(request, SESSION_COOKIE);
  if (!sessionId) return problem("signed_out");

  // The sender chooses the cookie, so a new one each time would get past the
  // limit for a session. This one comes before anything is looked up.
  const network = await env.ADDRESS_LIMIT.limit({ key: networkOf(request) });
  if (!network.success) return problem("too_many_requests");
  const { success } = await env.SESSION_LIMIT.limit({ key: await sha256(sessionId) });
  if (!success) return problem("too_many_requests");

  const stub = await sessionFor(env, sessionId);
  const session = await stub.open();
  if (session.status === "unavailable") return problem("github_unavailable");
  if (session.status === "signed-out") {
    const response = problem("signed_out");
    clearCookie(response, SESSION_COOKIE);
    return response;
  }

  const { person, accessToken } = session;
  const signedIn: SignedInContext = {
    ...context,
    person,
    accessToken,
    github: new GitHubApi(accessToken),
    session: stub,
  };
  const response = await handleSignedIn(route, signedIn);
  // Restart the browser's 30 days too, to match the session's. Not when the
  // route found that GitHub no longer accepts the sign-in.
  if (response.status !== 401) setCookie(response, SESSION_COOKIE, sessionId);
  return response;
}

async function handleSignedIn(route: SignedInRoute, context: SignedInContext): Promise<Response> {
  if (route.access === "signed-in") return route.handle(context);
  const repository = await openRepository(context, route.needs);
  if (repository instanceof Response) return repository;
  return route.handle({ ...context, repository });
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
