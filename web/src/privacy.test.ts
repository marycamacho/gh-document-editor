import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ROOT = `${import.meta.dirname}/../..`;
const read = (path: string) => readFileSync(`${ROOT}/${path}`, "utf8");
const page = new DOMParser().parseFromString(read("web/privacy.html"), "text/html");
const textOf = (id: string) => (page.getElementById(id)?.textContent ?? "").replace(/\s+/g, " ");

describe("the privacy policy", () => {
  it("gives the times that the service uses", () => {
    expect(read("service/src/session.ts")).toContain("SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000");
    expect(textOf("stored")).toContain("30 days after you last used Wordwell");
    expect(textOf("browser")).toContain("30 days after you last used Wordwell");
    expect(read("service/src/editing.ts")).toContain("NOTICE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000");
    expect(textOf("stored")).toContain("7 days after you last typed");
    expect(read("service/src/sign-in-attempt.ts")).toContain("ATTEMPT_LIFETIME_MS = 10 * 60 * 1000");
    expect(textOf("browser")).toContain("up to 10 minutes");
  });

  it("says who is responsible and how to reach them", () => {
    expect(textOf("who")).toContain("is responsible");
    expect(page.querySelector('#who a[href^="mailto:"]')).not.toBeNull();
  });

  it("loads nothing from elsewhere", () => {
    expect(page.querySelector("script, img, iframe")).toBeNull();
  });

  it("is linked where people sign in, and in the list of repositories", () => {
    for (const screen of ["SignIn", "RepositoryList"]) {
      expect(read(`web/src/components/${screen}.svelte`), screen).toContain('href="/privacy"');
      expect(read(`web/src/components/${screen}.svelte`), screen).toContain("mailto:support@wordwell.page");
    }
  });
});
