import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditingAnswer, ProblemAnswer, StartEditingAnswer } from "../../shared/api";
import { type Answer, Browser, DAY, HOUR, mockGitHub, tokenAnswer } from "./helpers";

const ANA = { id: 1, login: "ana", name: "Ana" };
const BEN = { id: 2, login: "ben", name: "Ben" };
/** Alarms follow the real clock, so a date in the past would set them off at once. */
const START = Date.now();
const NOT_FOUND: Answer = { json: { message: "Not Found" }, status: 404 };
const GUIDE = "docs/guide.md";

/** A new repository for each test, because notices outlive a test. */
let repositoryId = 1000;
let answers: Parameters<typeof mockGitHub>[0] & object;
let calls: string[];
let push: boolean;
let found: Answer;

beforeEach(() => {
  repositoryId++;
  push = true;
  found = { json: { default_branch: "main" } };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  answers = {
    tokens: [tokenAnswer(1), tokenAnswer(2), tokenAnswer(3)],
    api: (request) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/user/installations") {
        const installation = { id: 1, account: { login: "team" }, target_type: "Organization" };
        return { json: { installations: [installation] } };
      }
      if (pathname === "/user/installations/1/repositories") {
        const handbook = {
          id: repositoryId,
          name: "handbook",
          owner: { login: "team" },
          default_branch: "main",
          permissions: { push },
        };
        return { json: { repositories: [handbook] } };
      }
      if (pathname.startsWith("/repos/team/handbook/rules/")) return { json: [] };
      if (pathname === "/graphql") {
        return { json: { data: { repository: { ref: { refUpdateRule: null } } } } };
      }
      return pathname === "/repos/team/handbook" ? found : undefined;
    },
  };
  ({ apiRequests: calls } = mockGitHub(answers));
});
afterEach(() => {
  vi.useRealTimers();
});

async function signedIn(person: typeof ANA): Promise<Browser> {
  answers.person = { json: person };
  const browser = new Browser();
  await browser.signIn();
  await browser.request("/api/repositories");
  return browser;
}
const address = (values: Record<string, string> = {}) =>
  `/api/editing?${new URLSearchParams({ repository: "team/handbook", ...values }).toString()}`;
const editors = async (browser: Browser) =>
  (await (await browser.request(address())).json<EditingAnswer>()).editors;
const start = async (browser: Browser, path = GUIDE, anyway = false) =>
  (
    await browser.post(address({ path, ...(anyway ? { anyway: "1" } : {}) }))
  ).json<StartEditingAnswer>();
const stop = (browser: Browser, path = GUIDE) => browser.delete(address({ path }));
const problemIn = async (response: Response) => (await response.json<ProblemAnswer>()).error;

describe("who is editing", () => {
  it("is shown to other people, with the time they started", async () => {
    const [ana, ben] = [await signedIn(ANA), await signedIn(BEN)];
    expect(await start(ana)).toEqual({ others: [], alreadyEditing: false });
    expect(await editors(ben)).toEqual([{ path: GUIDE, name: "Ana", since: START }]);
    expect(await editors(ana)).toEqual([]);
  });

  it("is told to the second person, who is shown only after choosing to edit anyway", async () => {
    const [ana, ben] = [await signedIn(ANA), await signedIn(BEN)];
    await start(ana);
    const others = [{ path: GUIDE, name: "Ana", since: START }];
    expect(await start(ben)).toEqual({ others, alreadyEditing: false });
    expect(await editors(ana)).toEqual([]);
    expect(await start(ben, GUIDE, true)).toEqual({ others, alreadyEditing: false });
    expect(await editors(ana)).toMatchObject([{ name: "Ben" }]);
    // Another document is free.
    expect((await start(ben, "README.md")).others).toEqual([]);
  });

  it("tells one of two people who start at the same moment", async () => {
    const [ana, ben] = [await signedIn(ANA), await signedIn(BEN)];
    const both = await Promise.all([start(ana), start(ben)]);
    expect(both.filter((a) => a.others.length === 0)).toHaveLength(1);
  });

  it("ends when the person stops, and only for that person and document", async () => {
    const [ana, ben] = [await signedIn(ANA), await signedIn(BEN)];
    await start(ana);
    await start(ana, "README.md");
    await stop(ben);
    expect(await editors(ben)).toHaveLength(2);
    expect((await stop(ana)).status).toBe(204);
    expect(await editors(ben)).toMatchObject([{ path: "README.md" }]);
  });

  it("is one notice for a person with two devices", async () => {
    const [phone, laptop, ben] = [await signedIn(ANA), await signedIn(ANA), await signedIn(BEN)];
    await start(phone);
    vi.setSystemTime(START + HOUR);
    expect(await start(laptop)).toEqual({ others: [], alreadyEditing: true });
    expect(await editors(ben)).toEqual([{ path: GUIDE, name: "Ana", since: START }]);
  });
});

describe("7 days without typing", () => {
  const notices = () => env.EDITING.getByName(String(repositoryId));

  it("ends the notice, counted from the last typing", async () => {
    const ana = await signedIn(ANA);
    await start(ana);
    // Asked directly: a sign-in does not last this long without a renewal.
    vi.setSystemTime(START + 6 * DAY);
    await notices().start(ANA, GUIDE, true);
    vi.setSystemTime(START + 12 * DAY);
    expect(await notices().others(BEN.id)).toEqual([{ path: GUIDE, name: "Ana", since: START }]);
    vi.setSystemTime(START + 13 * DAY);
    expect(await notices().others(BEN.id)).toEqual([]);
  });

  it("removes the name and path even if nobody opens the repository again", async () => {
    await notices().start(ANA, GUIDE, false);
    await notices().start(BEN, "README.md", false);
    const stored = () =>
      runInDurableObject(notices(), async (_, s) => JSON.stringify([...(await s.storage.list())]));
    vi.setSystemTime(START + 3 * DAY);
    await notices().start(BEN, "README.md", true);
    vi.setSystemTime(START + 7 * DAY);
    await runDurableObjectAlarm(notices());
    expect(await stored()).not.toContain("Ana");
    expect(await stored()).toContain("Ben");
    vi.setSystemTime(START + 10 * DAY);
    await runDurableObjectAlarm(notices());
    expect(await stored()).toBe("[]");
  });
});

describe("access to the notices", () => {
  it("needs sign-in, and a request from the app for a change", async () => {
    expect((await new Browser().request(address())).status).toBe(401);
    const ana = await signedIn(ANA);
    for (const method of ["POST", "DELETE"]) {
      const response = await ana.request(address({ path: GUIDE }), { method });
      expect(await problemIn(response)).toBe("request_blocked");
    }
  });

  it("is refused for a repository that is not in the person's list, without asking GitHub", async () => {
    const ana = await signedIn(ANA);
    const before = calls.length;
    const other = address({ repository: "team/private", path: GUIDE });
    for (const response of [await ana.request(other), await ana.post(other), await ana.delete(other)]) {
      expect(await problemIn(response)).toBe("repository_not_found");
    }
    expect(calls.length).toBe(before);
  });

  it("ends for a person who can no longer open the repository, even with an older list", async () => {
    const [ana, ben] = [await signedIn(ANA), await signedIn(BEN)];
    await start(ana);
    found = NOT_FOUND;
    const response = await ben.post(address({ path: GUIDE }));
    expect(await problemIn(response)).toBe("repository_not_found");
    expect(await problemIn(await ana.request(address()))).toBe("repository_not_found");
  });

  it("lets a person who can only read see them, and not add one", async () => {
    const ana = await signedIn(ANA);
    await start(ana);
    push = false;
    const ben = await signedIn(BEN);
    expect(await editors(ben)).toMatchObject([{ name: "Ana" }]);
    expect(await problemIn(await ben.post(address({ path: GUIDE })))).toBe("read_only");
    expect((await stop(ben)).status).toBe(204);
  });

  it("does not pass to a new repository with the same name", async () => {
    await start(await signedIn(ANA));
    repositoryId++;
    expect(await editors(await signedIn(BEN))).toEqual([]);
  });

  it.each(["", "../a.md", ".env", "docs/picture.png"])("refuses the path %j", async (path) => {
    const ana = await signedIn(ANA);
    expect(await problemIn(await ana.post(address({ path })))).toBe("path_not_allowed");
    expect(await problemIn(await ana.delete(address({ path })))).toBe("path_not_allowed");
  });
});
