import { env, exports } from "cloudflare:workers";
import { vi } from "vitest";

export const ORIGIN = "https://wordwell.test";
export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

const TOKEN_URL = "https://github.com/login/oauth/access_token";
const PERSON_URL = "https://api.github.com/user";

/** What GitHub will say. Data, not a Response: the runtime ties each Response to
 *  the request that created it, so it has to be built when it is asked for. */
export type Answer =
  | { json: unknown; status?: number; headers?: Record<string, string> }
  | { html: string; status: number }
  /** A file in the raw format. */
  | { raw: string }
  /** An earlier version of a file. GitHub names a different format for it. */
  | { text: string }
  /** Status 204, with nothing in it. */
  | { empty: true }
  | { networkError: true };

function toResponse(answer: Answer): Response {
  if ("networkError" in answer) throw new TypeError("Network connection lost");
  if ("html" in answer) return new Response(answer.html, { status: answer.status });
  if ("raw" in answer) {
    return new Response(answer.raw, {
      headers: { "Content-Type": "application/vnd.github.raw+json; charset=utf-8" },
    });
  }
  if ("text" in answer) {
    return new Response(answer.text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  if ("empty" in answer) return new Response(null, { status: 204 });
  return Response.json(answer.json, { status: answer.status ?? 200, headers: answer.headers });
}

/** Answers a call to api.github.com other than "who is this", or undefined if unplanned. */
export type ApiAnswerer = (request: Request) => Answer | undefined | Promise<Answer | undefined>;

/**
 * Stands in for GitHub. Each token request takes the next answer from `tokens`.
 * An unplanned request fails the test. `beforeTokenAnswer` runs while GitHub is
 * "thinking".
 */
export function mockGitHub(
  answers: {
    tokens?: Answer[];
    person?: Answer;
    beforeTokenAnswer?: () => Promise<void>;
    api?: ApiAnswerer;
  } = {},
) {
  const tokenAnswers = [...(answers.tokens ?? [])];
  const tokenRequests: URLSearchParams[] = [];
  /** Path and query of each API call, in order. */
  const apiRequests: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    let answer: Answer | undefined;
    if (request.url === TOKEN_URL) {
      tokenRequests.push(new URLSearchParams(await request.text()));
      await answers.beforeTokenAnswer?.();
      answer = tokenAnswers.shift();
    } else if (request.url === PERSON_URL) {
      answer = answers.person ?? { json: { id: 7, login: "writer", name: "A Writer" } };
    } else if (request.url.startsWith("https://api.github.com/")) {
      const url = new URL(request.url);
      apiRequests.push(url.pathname + url.search);
      answer = await answers.api?.(request);
    }
    if (!answer) throw new Error(`Unplanned request to ${request.url}`);
    return toResponse(answer);
  });
  return { tokenRequests, apiRequests };
}

export const tokenAnswer = (n: number): Answer => ({
  json: {
    access_token: `ghu_access_${n}`,
    refresh_token: `ghr_refresh_${n}`,
    expires_in: 8 * 60 * 60,
    refresh_token_expires_in: 15897600,
    token_type: "bearer",
  },
});

export const tokenError = (error: string): Answer => ({ json: { error } });
export const offline: Answer = { networkError: true };

/** What the web app adds to every change. */
export const APP_HEADERS = { Origin: ORIGIN, "X-Wordwell": "1" };

let visitor = 0;
/** A new address for each test, so one test cannot use up another's rate limit. */
export const newVisitor = () => `192.0.2.${++visitor}`;

type Handler = (request: Request, env: Env) => Promise<Response>;

/** A minimal browser: keeps cookies, and does not follow redirects. */
export class Browser {
  readonly cookies = new Map<string, string>();
  /** `handler` replaces the service, for testing the router with routes of the test's own. */
  constructor(
    private readonly address = newVisitor(),
    private readonly handler: Handler = (request) => exports.default.fetch(request),
  ) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("CF-Connecting-IP", this.address);
    if (this.cookies.size) {
      headers.set("Cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    const response = await this.handler(
      new Request(ORIGIN + path, { ...init, headers, redirect: "manual" }),
      env,
    );
    for (const line of response.headers.getSetCookie()) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return response;
  }

  /** Goes to GitHub's approval page. Returns the details sent along. */
  async startSignIn(): Promise<URLSearchParams> {
    const response = await this.request("/auth/sign-in");
    return new URL(response.headers.get("Location") ?? "").searchParams;
  }

  async signIn(): Promise<Response> {
    const sent = await this.startSignIn();
    return this.request(`/auth/callback?code=one-time-code&state=${sent.get("state")}`);
  }

  signOut(headers: HeadersInit = APP_HEADERS): Promise<Response> {
    return this.request("/auth/sign-out", { method: "POST", headers });
  }

  /** A change sent the way the web app sends it. */
  post(path: string, headers: HeadersInit = APP_HEADERS): Promise<Response> {
    return this.request(path, { method: "POST", headers });
  }

  delete(path: string, headers: HeadersInit = APP_HEADERS): Promise<Response> {
    return this.request(path, { method: "DELETE", headers });
  }
}
