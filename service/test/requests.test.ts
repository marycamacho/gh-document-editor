import { describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../src/http";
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
});
