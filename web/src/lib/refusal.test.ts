import { describe, expect, it } from "vitest";
import { messageForOwner, refusalFrom, whoToContact } from "./refusal";

const TIME = new Date("2027-01-02T03:04:05Z");

describe("the message for an owner or admin", () => {
  it("says what happened, what Wordwell needs, and what GitHub said", () => {
    const message = messageForOwner("team/handbook", "docs/guide.md", TIME, {
      cause: "rules",
      ownerIs: "organization",
      reason: "At least 1 approving review is required.",
    });
    expect(message).toBe(`Wordwell could not save a change to team/handbook.
Document: docs/guide.md
Time: 2027-01-02 03:04 UTC

This repository now has rules that Wordwell cannot work with. Wordwell
saves changes directly, or through pull requests that need no
approvals and no checks. It cannot wait for approvals or checks.

To keep using Wordwell with this repository, remove the approval and
check requirements for its main branch in the repository's settings on
GitHub. Otherwise, tell the people using Wordwell that this repository
cannot be used with it.

GitHub said: At least 1 approving review is required.

The person's changes are safe in Wordwell on their device.`);
  });

  it.each([
    ["access", /give them write access on GitHub/],
    ["archived", /unarchive it on GitHub/],
  ] as const)("says what to do about %s", (cause, expected) => {
    const message = messageForOwner("team/handbook", "a.md", TIME, {
      cause,
      ownerIs: null,
      reason: "",
    });
    expect(message).toMatch(expected);
    expect(message).not.toMatch(/GitHub said/);
  });

  it("names an action, and does not speak of text on a device", () => {
    const about = { action: "Rename guide.md", path: "docs/guide.md" };
    const message = messageForOwner("team/handbook", about, TIME, {
      cause: "archived",
      ownerIs: null,
      reason: "",
    });
    expect(message).toContain("Action: Rename guide.md\nPath: docs/guide.md\nTime: ");
    expect(message).not.toContain("on their device");
  });

  it("names who to contact", () => {
    const refused = { cause: "rules", reason: "" } as const;
    expect(whoToContact("ana/notes", { ...refused, ownerIs: "person" })).toMatch(/Contact ana, who/);
    expect(whoToContact("team/notes", { ...refused, ownerIs: "organization" })).toMatch(
      /an owner of team on GitHub, or an admin/,
    );
  });

  it("is only for problems an owner or admin has to solve", () => {
    expect(refusalFrom("repository_not_found")?.cause).toBe("access");
    expect(refusalFrom("repository_unusable")?.cause).toBe("rules");
    for (const code of ["no_connection", "github_unavailable", "document_changed", "signed_out"]) {
      expect(refusalFrom(code)).toBeNull();
    }
  });
});
