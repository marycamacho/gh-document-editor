import { beforeEach, describe, expect, it, vi } from "vitest";
import { sha256 } from "../src/crypto";
import { SESSION_COOKIE } from "../src/http";
import { Browser, mockGitHub, offline, ORIGIN, tokenAnswer, tokenError } from "./helpers";

let logged: string[];
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push(line));
});

const location = (response: Response) => response.headers.get("Location");

describe("signing in", () => {
  it("sends the person to GitHub with state, PKCE and a request for an expiring token", async () => {
    const response = await new Browser().request("/auth/sign-in");
    const url = new URL(location(response) ?? "");
    expect(response.status).toBe(302);
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "test-client-id",
      redirect_uri: `${ORIGIN}/auth/callback`,
      state: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: "S256",
      scope: "offline_access",
    });
  });

  it("signs the person in and shows their GitHub name", async () => {
    const { tokenRequests } = mockGitHub({ tokens: [tokenAnswer(1)] });
    const browser = new Browser();
    const sent = await browser.startSignIn();
    const response = await browser.request(`/auth/callback?code=abc&state=${sent.get("state")}`);

    expect(location(response)).toBe(`${ORIGIN}/`);
    const exchange = tokenRequests[0]!;
    expect(exchange.get("code")).toBe("abc");
    expect(await sha256(exchange.get("code_verifier")!)).toBe(sent.get("code_challenge"));

    const session = await browser.request("/api/session");
    expect(await session.json()).toEqual({ login: "writer", name: "A Writer" });
  });

  it("uses the account name when the GitHub profile has no name", async () => {
    mockGitHub({
      tokens: [tokenAnswer(1)],
      person: { json: { id: 7, login: "writer", name: null } },
    });
    const browser = new Browser();
    await browser.signIn();
    expect(await (await browser.request("/api/session")).json()).toMatchObject({ name: "writer" });
  });

  it("never sends a GitHub token to the browser", async () => {
    mockGitHub({ tokens: [tokenAnswer(1)] });
    const browser = new Browser();
    const responses = [await browser.signIn(), await browser.request("/api/session")];
    for (const response of responses) {
      const everything = JSON.stringify([...response.headers]) + (await response.text());
      expect(everything).not.toMatch(/gh[ur]_/);
    }
  });

  it("sets a session cookie with every protection on", async () => {
    mockGitHub({ tokens: [tokenAnswer(1)] });
    const response = await new Browser().signIn();
    const line = response.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    expect(line).toMatch(
      /^__Host-wordwell=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000$/,
    );
  });

  it("gives a new session at each sign-in and ends the one before", async () => {
    mockGitHub({ tokens: [tokenAnswer(1), tokenAnswer(2)] });
    const browser = new Browser();
    await browser.signIn();
    const old = new Browser();
    old.cookies.set(SESSION_COOKIE, browser.cookies.get(SESSION_COOKIE)!);

    await browser.signIn();
    expect(browser.cookies.get(SESSION_COOKIE)).not.toBe(old.cookies.get(SESSION_COOKIE));
    expect((await browser.request("/api/session")).status).toBe(200);
    expect((await old.request("/api/session")).status).toBe(401);
  });
});

describe("sign-in that does not finish", () => {
  it("refuses a return with the wrong state, and does not allow a second try", async () => {
    const { tokenRequests } = mockGitHub();
    const browser = new Browser();
    const sent = await browser.startSignIn();
    const cookies = new Map(browser.cookies);

    const wrong = await browser.request("/auth/callback?code=abc&state=wrong");
    expect(location(wrong)).toBe(`${ORIGIN}/?sign-in=failed`);

    for (const [name, value] of cookies) browser.cookies.set(name, value);
    const retry = await browser.request(`/auth/callback?code=abc&state=${sent.get("state")}`);
    expect(location(retry)).toBe(`${ORIGIN}/?sign-in=failed`);
    expect(tokenRequests).toHaveLength(0);
  });

  it("refuses a return in a browser that did not start the sign-in", async () => {
    const { tokenRequests } = mockGitHub();
    const sent = await new Browser().startSignIn();
    const other = new Browser();
    const response = await other.request(`/auth/callback?code=abc&state=${sent.get("state")}`);
    expect(location(response)).toBe(`${ORIGIN}/?sign-in=failed`);
    expect(tokenRequests).toHaveLength(0);
  });

  it("says so when the person cancels on GitHub", async () => {
    const browser = new Browser();
    const sent = await browser.startSignIn();
    const response = await browser.request(
      `/auth/callback?error=access_denied&state=${sent.get("state")}`,
    );
    expect(location(response)).toBe(`${ORIGIN}/?sign-in=cancelled`);
  });

  it.each([
    ["the code is no longer valid", tokenError("bad_verification_code"), "failed"],
    ["our own GitHub settings are wrong", tokenError("incorrect_client_credentials"), "unavailable"],
    ["GitHub cannot be reached", offline, "unavailable"],
    ["GitHub answers with an error page", { html: "<html>", status: 502 }, "unavailable"],
    ["the token would never expire", { json: { access_token: "ghu_x" } }, "unavailable"],
  ])("gives a next step when %s", async (_, answer, expected) => {
    mockGitHub({ tokens: [answer] });
    const browser = new Browser();
    const response = await browser.signIn();
    expect(location(response)).toBe(`${ORIGIN}/?sign-in=${expected}`);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
  });
});

describe("signing out", () => {
  it("ends the session on the service, not only in the browser", async () => {
    mockGitHub({ tokens: [tokenAnswer(1)] });
    const browser = new Browser();
    await browser.signIn();
    const kept = browser.cookies.get(SESSION_COOKIE)!;

    expect((await browser.signOut()).status).toBe(204);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);

    browser.cookies.set(SESSION_COOKIE, kept);
    expect((await browser.request("/api/session")).status).toBe(401);
  });
});

describe("logs", () => {
  it("record GitHub's error code and nothing private", async () => {
    mockGitHub({ tokens: [tokenError("bad_verification_code")] });
    await new Browser().signIn();
    expect(logged).toEqual([
      '{"event":"github_sign_in_refused","status":200,"code":"bad_verification_code"}',
    ]);
  });
});
