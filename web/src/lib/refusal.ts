/**
 * The message a person sends to an owner or admin when only they can make
 * publishing work again (spec section 4.3). It never contains the document's text.
 */
import type { ProblemCode, Refusal } from "../../../shared/api";

/** What is known about why GitHub refused. */
export interface RefusedPublish {
  cause: Refusal["cause"];
  ownerIs: Refusal["ownerIs"] | null;
  reason: string;
}

/** The refusal behind a problem, or null when it is one that passes or that the person can solve. */
export function refusalFrom(code: string, refusal?: Refusal): RefusedPublish | null {
  if (refusal) return refusal;
  const causes: Partial<Record<ProblemCode, Refusal["cause"]>> = {
    repository_not_found: "access",
    read_only: "access",
    repository_unusable: "rules",
  };
  const cause = causes[code as ProblemCode];
  return cause ? { cause, ownerIs: null, reason: "" } : null;
}

export function whoToContact(repository: string, { ownerIs }: RefusedPublish): string {
  const owner = repository.split("/")[0];
  if (ownerIs === "person") return `Contact ${owner}, who owns this repository.`;
  if (ownerIs === "organization") {
    return `Contact an owner of ${owner} on GitHub, or an admin of this repository.`;
  }
  return `Contact ${owner} on GitHub, or an admin of this repository.`;
}

const EXPLANATIONS: Record<Refusal["cause"], string> = {
  rules: `This repository now has rules that Wordwell cannot work with. Wordwell
saves changes directly, or through pull requests that need no
approvals and no checks. It cannot wait for approvals or checks.

To keep using Wordwell with this repository, remove the approval and
check requirements for its main branch in the repository's settings on
GitHub. Otherwise, tell the people using Wordwell that this repository
cannot be used with it.`,
  access: `This person no longer has permission to change this repository. To let
them save again, give them write access on GitHub.`,
  archived: `This repository is archived, so nothing can be saved to it. To use
it again, unarchive it on GitHub.`,
};

export function messageForOwner(
  repository: string,
  /** The document that could not be saved, or the action that could not be done. */
  about: string | { action: string; path: string },
  time: Date,
  { cause, reason }: RefusedPublish,
): string {
  const utc = time.toISOString().slice(0, 16).replace("T", " ");
  const isSave = typeof about === "string";
  const what = isSave ? `Document: ${about}` : `Action: ${about.action}\nPath: ${about.path}`;
  return [
    `Wordwell could not save a change to ${repository}.\n${what}\nTime: ${utc} UTC`,
    EXPLANATIONS[cause],
    ...(reason ? [`GitHub said: ${reason}`] : []),
    ...(isSave ? ["The person's changes are safe in Wordwell on their device."] : []),
  ].join("\n\n");
}
