import { exports } from "cloudflare:workers";
import { vi } from "vitest";

export const ORIGIN = "https://wordwell.test";
export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

const TOKEN_URL = "https://github.com/login/oauth/access_token";
const PERSON_URL = "https://api.github.com/user";

/** What GitHub will say. Data, not a Response: the runtime ties each Response to
 *  the request that created it, so it has to be built when it is asked for. */
export type Answer =
  | { json: unknown }
  | { html: string; status: number }
  | { networkError: true };

function toResponse(answer: Answer): Response {
  if ("networkError" in answer) throw new TypeError("Network connection lost");
  if ("html" in answer) return new Response(answer.html, { status: answer.status });
  return Response.json(answer.json);
}

/**
 * Stands in for GitHub. Each token request takes the next answer from `tokens`.
 * An unplanned request fails the test. `beforeTokenAnswer` runs while GitHub is
 * "thinking".
 */
export function mockGitHub(
  answers: { tokens?: Answer[]; person?: Answer; beforeTokenAnswer?: () => Promise<void> } = {},
) {
  const tokenAnswers = [...(answers.tokens ?? [])];
  const tokenRequests: URLSearchParams[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    let answer: Answer | undefined;
    if (request.url === TOKEN_URL) {
      tokenRequests.push(new URLSearchParams(await request.text()));
      await answers.beforeTokenAnswer?.();
      answer = tokenAnswers.shift();
    } else if (request.url === PERSON_URL) {
      answer = answers.person ?? { json: { id: 7, login: "writer", name: "A Writer" } };
    }
    if (!answer) throw new Error(`Unplanned request to ${request.url}`);
    return toResponse(answer);
  });
  return { tokenRequests };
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

let visitor = 0;
/** A new address for each test, so one test cannot use up another's rate limit. */
export const newVisitor = () => `192.0.2.${++visitor}`;

/** A minimal browser: keeps cookies, and does not follow redirects. */
export class Browser {
  readonly cookies = new Map<string, string>();
  constructor(private readonly address = newVisitor()) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("CF-Connecting-IP", this.address);
    if (this.cookies.size) {
      headers.set("Cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    const response = await exports.default.fetch(
      new Request(ORIGIN + path, { ...init, headers, redirect: "manual" }),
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

  signOut(headers: HeadersInit = { Origin: ORIGIN, "X-Wordwell": "1" }): Promise<Response> {
    return this.request("/auth/sign-out", { method: "POST", headers });
  }
}
