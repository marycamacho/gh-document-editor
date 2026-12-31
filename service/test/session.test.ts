import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomId } from "../src/crypto";
import { DAY, HOUR, mockGitHub, offline, tokenAnswer, tokenError } from "./helpers";

const person = { id: 7, login: "writer", name: "A Writer" };
const START = Date.parse("2027-01-01T00:00:00Z");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Only the clock is replaced, so timers and storage work as they normally do.
  vi.useFakeTimers({ toFake: ["Date"], now: START });
});
afterEach(() => {
  vi.useRealTimers();
});

const at = (elapsed: number) => vi.setSystemTime(START + elapsed);

async function newSession() {
  const session = env.SESSIONS.getByName(randomId());
  await session.start(person, {
    accessToken: "ghu_access_0",
    refreshToken: "ghr_refresh_0",
    accessExpiresAt: START + 8 * HOUR,
  });
  return session;
}

describe("token renewal", () => {
  it("does not contact GitHub while the token is good", async () => {
    const { tokenRequests } = mockGitHub();
    const session = await newSession();
    at(7 * HOUR);
    expect(await session.open()).toMatchObject({ status: "active", accessToken: "ghu_access_0" });
    expect(tokenRequests).toHaveLength(0);
  });

  it("continues past 8 hours, using each renewal code once", async () => {
    const { tokenRequests } = mockGitHub({ tokens: [tokenAnswer(1), tokenAnswer(2)] });
    const session = await newSession();
    at(9 * HOUR);
    expect(await session.open()).toMatchObject({ status: "active", accessToken: "ghu_access_1" });
    at(18 * HOUR);
    expect(await session.open()).toMatchObject({ status: "active", accessToken: "ghu_access_2" });
    expect(tokenRequests.map((r) => r.get("refresh_token"))).toEqual([
      "ghr_refresh_0",
      "ghr_refresh_1",
    ]);
  });

  it("renews once when several requests need it at the same moment", async () => {
    const { tokenRequests } = mockGitHub({
      tokens: [tokenAnswer(1)],
      // Long enough for every request to arrive while the first is waiting.
      beforeTokenAnswer: () => scheduler.wait(50),
    });
    const session = await newSession();
    at(9 * HOUR);
    const opened = await Promise.all(Array.from({ length: 10 }, () => session.open()));
    for (const result of opened) {
      expect(result).toMatchObject({ status: "active", accessToken: "ghu_access_1" });
    }
    expect(tokenRequests).toHaveLength(1);
  });

  it("does not bring a session back when the person signs out during a renewal", async () => {
    const session = await newSession();
    mockGitHub({
      tokens: [tokenAnswer(1)],
      beforeTokenAnswer: () => env.SESSIONS.get(session.id).end(),
    });
    at(9 * HOUR);
    expect(await session.open()).toEqual({ status: "signed-out" });
    expect(await session.open()).toEqual({ status: "signed-out" });
  });

  it("signs the person out when GitHub no longer accepts the sign-in", async () => {
    mockGitHub({ tokens: [tokenError("bad_refresh_token")] });
    const session = await newSession();
    at(9 * HOUR);
    expect(await session.open()).toEqual({ status: "signed-out" });
  });

  it.each([
    ["GitHub is down", offline],
    ["our own GitHub settings are wrong", tokenError("incorrect_client_credentials")],
  ])("keeps the session when %s, and recovers", async (_, trouble) => {
    mockGitHub({ tokens: [trouble, tokenAnswer(1)] });
    const session = await newSession();
    at(9 * HOUR);
    expect(await session.open()).toEqual({ status: "unavailable" });
    expect(await session.open()).toMatchObject({ status: "active", accessToken: "ghu_access_1" });
  });

  it("uses the last minutes of a token when GitHub is down", async () => {
    mockGitHub({ tokens: [offline] });
    const session = await newSession();
    at(8 * HOUR - 60_000);
    expect(await session.open()).toMatchObject({ status: "active", accessToken: "ghu_access_0" });
  });
});

describe("30 days without use", () => {
  it("counts from the last use, not from sign-in", async () => {
    mockGitHub({ tokens: [tokenAnswer(1), tokenAnswer(2)] });
    const session = await newSession();
    at(29 * DAY);
    expect((await session.open()).status).toBe("active");
    at(58 * DAY);
    expect((await session.open()).status).toBe("active");
    at(88 * DAY);
    expect((await session.open()).status).toBe("signed-out");
  });

  it("removes the stored tokens even if the person never returns", async () => {
    mockGitHub({ tokens: [tokenAnswer(1)] });
    const session = await newSession();
    const stored = () => runInDurableObject(session, async (_, s) => (await s.storage.list()).size);

    at(10 * DAY);
    await session.open();
    at(30 * DAY);
    await runDurableObjectAlarm(session);
    expect(await stored()).toBe(1);
    at(40 * DAY);
    await runDurableObjectAlarm(session);
    expect(await stored()).toBe(0);
  });
});

describe("stored tokens", () => {
  it("are encrypted", async () => {
    const session = await newSession();
    const record = await runInDurableObject(session, (_, s) =>
      s.storage.get<{ tokens: { data: ArrayBuffer } }>("session"),
    );
    const data = new TextDecoder().decode(record!.tokens.data);
    expect(data).not.toContain("ghu_");
    expect(JSON.stringify(record)).not.toContain("ghu_");
  });

  it("cannot be read in another session", async () => {
    const [first, second] = [await newSession(), await newSession()];
    const record = await runInDurableObject(first, (_, s) => s.storage.get("session"));
    await runInDurableObject(second, (_, s) => s.storage.put("session", record));
    expect(await second.open()).toEqual({ status: "signed-out" });
  });
});
