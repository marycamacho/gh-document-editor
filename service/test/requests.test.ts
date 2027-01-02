import { describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE } from "../src/http";
import { handleRequest, networkOf } from "../src/router";
import { Browser, mockGitHub, ORIGIN, tokenAnswer } from "./helpers";

describe("requests that change something", () => {
  it.each([
    ["from another site", { Origin: "https://elsewhere.test", "X-Wordwell": "1" }],
    ["with no origin", { "X-Wordwell": "1" }],
    ["without the app's header", { Origin: ORIGIN }],
  ])("are blocked %s, and change nothing", async (_, headers) => {
    mockGitHub({ tokens: [tokenAnswer(1)] });
    const browser = new Browser();
    await browser.signIn();
    expect((await browser.signOut(headers)).status).toBe(403);
    expect((await browser.request("/api/session")).status).toBe(200);
  });
});

describe("every response from the service", () => {
  it.each(["/api/session", "/auth/sign-in", "/api/unknown"])("%s is never cached", async (path) => {
    const response = await new Browser().request(path);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});

describe("requests without a working session", () => {
  it("get a plain message and lose a cookie that no longer works", async () => {
    const browser = new Browser();
    browser.cookies.set(SESSION_COOKIE, "x".repeat(43));
    const response = await browser.request("/api/session");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "signed_out",
      message: "You are signed out. Sign in to continue.",
    });
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("get 404 for an address or method that does not exist", async () => {
    const browser = new Browser();
    expect((await browser.request("/api/unknown")).status).toBe(404);
    expect((await browser.request("/auth/sign-out")).status).toBe(404);
  });
});

describe("rate limits", () => {
  it("slow down one visitor without affecting others", async () => {
    const busy = new Browser();
    const statuses: number[] = [];
    // The window is fixed to the clock, so allow for it rolling over once.
    for (let i = 0; i < 61; i++) statuses.push((await busy.request("/auth/sign-in")).status);
    expect(statuses[0]).toBe(302);
    expect(statuses).toContain(429);
    expect((await new Browser().request("/auth/sign-in")).status).toBe(302);
  });

  it("slow down a visitor who makes up a new session each time, before anything is looked up", async () => {
    const limit = vi.fn(() => Promise.resolve({ success: limit.mock.calls.length <= 2 }));
    const getByName = vi.fn(() => ({ open: () => Promise.resolve({ status: "signed-out" }) }));
    const handle = () => new Response();
    const visitor = new Browser("192.0.2.250", (request, env) =>
      handleRequest([{ method: "GET", path: "/test", access: "signed-in", handle }], request, {
        ...env,
        ADDRESS_LIMIT: { limit },
        SESSIONS: { getByName },
      } as unknown as Env),
    );
    const statuses: number[] = [];
    for (const letter of ["a", "b", "c", "d"]) {
      visitor.cookies.set(SESSION_COOKIE, letter.repeat(43));
      statuses.push((await visitor.request("/test")).status);
    }
    expect(statuses).toEqual([401, 401, 429, 429]);
    expect(limit.mock.calls).toEqual(Array(4).fill([{ key: "192.0.2.250" }]));
    expect(getByName).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["192.0.2.1", "192.0.2.1"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2"],
    ["2001:db8:1:2::9", "2001:db8:1:2"],
    ["2001:db8::9", "2001:db8:0:0"],
    ["::1", "0:0:0:0"],
  ])("count %s as %s", (address, network) => {
    const headers = { "CF-Connecting-IP": address };
    expect(networkOf(new Request(ORIGIN, { headers }))).toBe(network);
  });
});
