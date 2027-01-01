/** Sign in with GitHub, sign out, and "who is signed in" (spec sections 4.1 and 6). */
import type { SessionAnswer } from "../../shared/api";
import { randomId, sha256 } from "./crypto";
import { approvalUrl, exchangeCode, fetchPerson } from "./github-auth";
import {
  ATTEMPT_COOKIE,
  clearCookie,
  readCookie,
  redirect,
  SESSION_COOKIE,
  setCookie,
} from "./http";
import { type PublicContext, type Route, sessionFor } from "./router";

/** Shown by the web app as a plain-language message. */
type SignInProblem = "cancelled" | "failed" | "unavailable";

const redirectUri = (env: Env) => `${env.APP_ORIGIN}/auth/callback`;

async function attemptFor(env: Env, attemptId: string) {
  return env.SIGN_IN_ATTEMPTS.getByName(await sha256(attemptId));
}

async function endSession(env: Env, request: Request): Promise<void> {
  const sessionId = readCookie(request, SESSION_COOKIE);
  if (sessionId) await (await sessionFor(env, sessionId)).end();
}

async function startSignIn({ env }: PublicContext): Promise<Response> {
  const attemptId = randomId();
  const state = randomId();
  const codeVerifier = randomId();
  await (await attemptFor(env, attemptId)).start(state, codeVerifier);

  const response = redirect(
    approvalUrl({
      clientId: env.GITHUB_CLIENT_ID,
      redirectUri: redirectUri(env),
      state,
      codeChallenge: await sha256(codeVerifier),
    }),
  );
  setCookie(response, ATTEMPT_COOKIE, attemptId);
  return response;
}

/** The new session's identifier, or why there isn't one. */
async function completeSignIn({
  request,
  url,
  env,
}: PublicContext): Promise<{ sessionId: string } | { problem: SignInProblem }> {
  const attemptId = readCookie(request, ATTEMPT_COOKIE);
  const state = url.searchParams.get("state");
  if (!attemptId || !state) return { problem: "failed" };

  const codeVerifier = await (await attemptFor(env, attemptId)).finish(state);
  if (!codeVerifier) return { problem: "failed" };
  if (url.searchParams.get("error") === "access_denied") return { problem: "cancelled" };
  const code = url.searchParams.get("code");
  if (!code) return { problem: "failed" };

  const tokens = await exchangeCode(
    { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET },
    { code, codeVerifier, redirectUri: redirectUri(env) },
  );
  if (!tokens.ok) return { problem: tokens.reason === "refused" ? "failed" : "unavailable" };

  const person = await fetchPerson(tokens.value.accessToken);
  if (!person.ok) return { problem: "unavailable" };

  // Always a new identifier, so one planted before sign-in is worthless after.
  const sessionId = randomId();
  await (await sessionFor(env, sessionId)).start(person.value, tokens.value);
  return { sessionId };
}

async function finishSignIn(context: PublicContext): Promise<Response> {
  const outcome = await completeSignIn(context);
  const signedIn = "sessionId" in outcome;
  const response = redirect(
    context.env.APP_ORIGIN + (signedIn ? "/" : `/?sign-in=${outcome.problem}`),
  );
  clearCookie(response, ATTEMPT_COOKIE);
  if (signedIn) {
    await endSession(context.env, context.request);
    setCookie(response, SESSION_COOKIE, outcome.sessionId);
  }
  return response;
}

async function signOut({ env, request }: PublicContext): Promise<Response> {
  await endSession(env, request);
  const response = new Response(null, { status: 204 });
  clearCookie(response, SESSION_COOKIE);
  return response;
}

export const signInRoutes: Route[] = [
  { method: "GET", path: "/auth/sign-in", access: "public", handle: startSignIn },
  { method: "GET", path: "/auth/callback", access: "public", handle: finishSignIn },
  // Public so that signing out works even when the session has already ended or
  // GitHub is not responding.
  { method: "POST", path: "/auth/sign-out", access: "public", handle: signOut },
  {
    method: "GET",
    path: "/api/session",
    access: "signed-in",
    handle: ({ person }) =>
      Response.json({ login: person.login, name: person.name } satisfies SessionAnswer),
  },
];
