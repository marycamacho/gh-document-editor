/**
 * Publishing a change (spec sections 3.3, 4.3, 4.6 to 4.8 and 5.4). It adds one
 * commit to the default branch, never by force, or adds nothing at all.
 */
import {
  MAX_TEXTS,
  type ProblemCode,
  type PublishAnswer,
  type Refusal,
  type StoreTextsRequest,
} from "../../shared/api";
import { folderOf, isDocumentPath, nameOf, VERSION } from "../../shared/paths";
import { randomId } from "./crypto";
import type { ApiFailure, ApiResult } from "./github-api";
import { endNotice } from "./editing";
import { problem, readJson } from "./http";
import { log } from "./log";
import {
  apiProblemResponse,
  checkPublishing,
  type MergeMethod,
  type Publishing,
  problemWithRepository,
  repositoryPath,
} from "./repositories";
import type { RepositoryContext, Route } from "./router";

/** How often to start again because someone else published something in between. */
const ATTEMPTS = 4;
const MERGE_TRIES = 3;
const MERGE_WAIT_MS = 1000;

/** A file or folder in a folder, as GitHub describes it. */
export interface Entry {
  name: string;
  oid: string;
  type: string;
  mode: number;
}

/** A file to add, replace or, with a null `sha`, delete. */
export type FileChange = { path: string; mode: string; type: "blob" } & (
  | { content: string }
  | { sha: string | null }
);

/** `done`: the repository is already like this, so there is nothing to publish. */
export type Plan =
  | "done"
  | ProblemCode
  | { files: FileChange[] }
  | { folder: string; entries: Entry[]; files: FileChange[] };

export interface Change {
  message: string;
  /** The folders that `plan` has to see. */
  look: { folder: string; other?: string };
  /**
   * What to change in the repository as it is now. Asked again when someone else
   * publishes in between. `entries` replaces everything that is in `folder`, and
   * `files` are changed after that.
   */
  plan: (snapshot: Snapshot) => Plan;
  /** In a repository with nothing in it: the first file, or why there cannot be one. */
  first: ProblemCode | { path: string; text: string };
}

/** The default branch as it is now. */
export interface Snapshot {
  head: string;
  tree: string;
  /** What is in the folder. Null if there is no such folder. */
  entries: Entry[] | null;
  /** The same for the other folder, or for the same one if there is no other. */
  otherEntries: Entry[] | null;
  /** The merge methods the repository's settings allow. */
  mergeMethods: MergeMethod[];
}

/** `again`: the branch changed in between, so nothing was published. */
type Outcome = "published" | "again" | ApiFailure;

const SNAPSHOT_QUERY = `query($owner: String!, $name: String!, $ref: String!, $folder: String!, $other: String!) {
  repository(owner: $owner, name: $name) {
    squashMergeAllowed
    rebaseMergeAllowed
    mergeCommitAllowed
    ref(qualifiedName: $ref) { target { oid ... on Commit { tree { oid } } } }
    folder: object(expression: $folder) {
      ... on Tree { entries { name oid type mode } }
    }
    other: object(expression: $other) {
      ... on Tree { entries { name oid type mode } }
    }
  }
}`;

/** Null when the branch does not exist, as in a repository with nothing in it yet. */
async function takeSnapshot(
  { github, repository }: RepositoryContext,
  { folder, other = folder }: Change["look"],
): Promise<ApiResult<Snapshot | null>> {
  const ref = `refs/heads/${repository.defaultBranch}`;
  const result = await github.graphql<{
    repository: {
      squashMergeAllowed: boolean;
      rebaseMergeAllowed: boolean;
      mergeCommitAllowed: boolean;
      ref: { target: { oid: string; tree: { oid: string } } } | null;
      folder: { entries?: Entry[] } | null;
      other: { entries?: Entry[] } | null;
    } | null;
  }>(SNAPSHOT_QUERY, {
    owner: repository.owner,
    name: repository.name,
    ref,
    folder: `${ref}:${folder}`,
    other: `${ref}:${other}`,
  });
  if (!result.ok) return result;
  const found = result.value.repository;
  if (!found) return { ok: false, reason: "gone" };
  if (!found.ref) return { ok: true, value: null };
  const mergeMethods: MergeMethod[] = [];
  if (found.squashMergeAllowed) mergeMethods.push("squash");
  if (found.rebaseMergeAllowed) mergeMethods.push("rebase");
  if (found.mergeCommitAllowed) mergeMethods.push("merge");
  const { oid: head, tree } = found.ref.target;
  return {
    ok: true,
    value: {
      head,
      tree: tree.oid,
      entries: found.folder?.entries ?? null,
      otherEntries: found.other?.entries ?? null,
      mergeMethods,
    },
  };
}

/** The same identifier git gives this content, so the two can be compared. */
async function gitVersion(content: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${content.length}\0`);
  const all = new Uint8Array(header.length + content.length);
  all.set(header);
  all.set(content, header.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", all));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** macOS and Windows treat names that differ only in capital letters as one file. */
export const sameName = (a: string, b: string) =>
  a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

const SYMBOLIC_LINK = 0o120000;
const EXECUTABLE = 0o100755;

export const fileMode = ({ mode }: Entry) => (mode === EXECUTABLE ? "100755" : "100644");
/** The file with exactly this name. A symbolic link is not one. */
export const findFile = (entries: Entry[] | null, name: string) =>
  entries?.find((e) => e.name === name && e.type === "blob" && e.mode !== SYMBOLIC_LINK);

/** Git has more ways to write a file's permissions than GitHub accepts in a new folder. */
function modeOf(entry: Entry): string {
  const isFile = entry.type === "blob" && entry.mode !== SYMBOLIC_LINK;
  return isFile ? fileMode(entry) : entry.mode.toString(8).padStart(6, "0");
}

/** The identifier of the repository's files with the change made. */
async function makeTree(
  { github, repository }: RepositoryContext,
  plan: Exclude<Plan, string>,
  snapshot: Snapshot,
): Promise<ApiResult<string>> {
  const create = async (body: unknown): Promise<ApiResult<string>> => {
    const path = `${repositoryPath(repository)}/git/trees`;
    const made = await github.change<{ sha: string }>("POST", path, body);
    return made.ok ? { ok: true, value: made.value.sha } : made;
  };
  if (!("entries" in plan)) return create({ base_tree: snapshot.tree, tree: plan.files });
  let all = await create({
    tree: plan.entries.map((e) => ({ path: e.name, mode: modeOf(e), type: e.type, sha: e.oid })),
  });
  if (all.ok && plan.folder) {
    const entry = { path: plan.folder, mode: "040000", type: "tree", sha: all.value };
    all = await create({ base_tree: snapshot.tree, tree: [entry] });
  }
  if (!all.ok || !plan.files.length) return all;
  return create({ base_tree: all.value, tree: plan.files });
}

/** Saves the change as a new commit that no branch has yet. */
async function makeCommit(
  context: RepositoryContext,
  { message }: Change,
  plan: Exclude<Plan, string>,
  snapshot: Snapshot,
): Promise<ApiResult<string>> {
  const tree = await makeTree(context, plan, snapshot);
  if (!tree.ok) return tree;
  const { github, repository } = context;
  const commit = await github.change<{ sha: string }>(
    "POST",
    `${repositoryPath(repository)}/git/commits`,
    { message, tree: tree.value, parents: [snapshot.head] },
  );
  return commit.ok ? { ok: true, value: commit.value.sha } : commit;
}

/** Whether the branch is no longer at `head`. */
async function hasMoved(context: RepositoryContext, change: Change, head: string) {
  const now = await takeSnapshot(context, change.look);
  return now.ok ? { ok: true as const, value: now.value?.head !== head } : now;
}

/** GitHub said no to the change itself, rather than having trouble or asking us to wait. */
const isRefusal = ({ reason }: ApiFailure) =>
  ["gone", "conflict", "refused", "forbidden", "plan_required"].includes(reason);

async function publishDirectly(
  context: RepositoryContext,
  change: Change,
  { head }: Snapshot,
  commit: string,
): Promise<Outcome> {
  const { github, repository } = context;
  const branch = encodeURIComponent(repository.defaultBranch);
  const moved = await github.change(
    "PATCH",
    `${repositoryPath(repository)}/git/refs/heads/${branch}`,
    { sha: commit, force: false },
  );
  if (moved.ok) return "published";
  if (!isRefusal(moved)) return moved;
  // GitHub refuses both a branch that has changed and one whose rules say no.
  const changed = await hasMoved(context, change, head);
  if (!changed.ok) return changed;
  return changed.value ? "again" : moved;
}

/** Merges the pull request, if the branch is still where it was. */
async function merge(
  context: RepositoryContext,
  change: Change,
  { head }: Snapshot,
  pull: string,
  commit: string,
  method: MergeMethod,
): Promise<Outcome> {
  const { github } = context;
  let last: ApiFailure | undefined;
  for (let i = 0; i < MERGE_TRIES; i++) {
    // GitHub can need a moment before a new pull request can be merged.
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, MERGE_WAIT_MS));
    // GitHub would combine the two if the branch has changed. Nobody has seen that text.
    const changed = await hasMoved(context, change, head);
    if (!changed.ok) return changed;
    if (changed.value) return "again";
    const merged = await github.change("PUT", `${pull}/merge`, {
      sha: commit,
      merge_method: method,
      ...(method === "rebase" ? {} : { commit_title: change.message, commit_message: "" }),
    });
    if (merged.ok) return "published";
    last = merged;
    if (!isRefusal(merged)) {
      // The answer may have been lost after GitHub merged it.
      const now = await github.get<{ merged: boolean }>(pull);
      return now.ok && now.value.merged ? "published" : merged;
    }
  }
  return last!;
}

/** GitHub refuses a pull request with a longer title. */
const MAX_TITLE = 256;

/** The commit message, cut off if it is too long for a title, but never inside a character. */
function titleFrom(message: string): string {
  if (message.length <= MAX_TITLE) return message;
  let title = "";
  for (const { segment } of new Intl.Segmenter("en").segment(message)) {
    if (title.length + segment.length >= MAX_TITLE) break;
    title += segment;
  }
  return `${title}…`;
}

/** Opens a pull request, merges it at once, and leaves no branch behind either way. */
async function publishThroughPullRequest(
  context: RepositoryContext,
  change: Change,
  snapshot: Snapshot,
  commit: string,
  allowedByRules: MergeMethod[],
): Promise<Outcome> {
  const { github, repository } = context;
  const method = allowedByRules.find((m) => snapshot.mergeMethods.includes(m));
  if (!method) {
    return { ok: false, reason: "refused", message: "No way of merging is allowed." };
  }
  const repo = repositoryPath(repository);
  const branch = `wordwell/${randomId()}`;
  const branchPath = `${repo}/git/refs/heads/${encodeURIComponent(branch)}`;

  const created = await github.change("POST", `${repo}/git/refs`, {
    ref: `refs/heads/${branch}`,
    sha: commit,
  });
  let outcome: Outcome;
  let pull: string | null = null;
  if (!created.ok) {
    if (isRefusal(created)) return created;
    // It may exist even though the answer was lost, so it is deleted below.
    outcome = created;
  } else {
    const opened = await github.change<{ number: number }>("POST", `${repo}/pulls`, {
      title: titleFrom(change.message),
      head: branch,
      base: repository.defaultBranch,
    });
    if (opened.ok) {
      pull = `${repo}/pulls/${opened.value.number}`;
      outcome = await merge(context, change, snapshot, pull, commit, method);
    } else outcome = opened;
  }
  if (pull && outcome !== "published") await github.change("PATCH", pull, { state: "closed" });
  const deleted = await github.change("DELETE", branchPath);
  // GitHub can be set to delete the branch itself after a merge.
  if (!deleted.ok && deleted.reason !== "refused" && deleted.reason !== "gone") {
    log("temporary_branch_left");
  }
  return outcome;
}

/** The first file in a repository with nothing in it. There is no branch to add to yet. */
async function publishFirst(
  { github, repository }: RepositoryContext,
  message: string,
  file: { path: string; text: string },
): Promise<Outcome> {
  const path = file.path.split("/").map(encodeURIComponent).join("/");
  const bytes = new TextEncoder().encode(file.text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  const made = await github.change("PUT", `${repositoryPath(repository)}/contents/${path}`, {
    message,
    content: btoa(binary),
    branch: repository.defaultBranch,
  });
  return made.ok ? "published" : made;
}

/** A GitHub problem that may pass, as an answer. */
function troubleWith(failure: ApiFailure, context: RepositoryContext) {
  // That message is about the repository list. Here it means too many tries.
  return failure.reason === "over_budget"
    ? problem("github_unavailable")
    : apiProblemResponse(failure.reason, context);
}

const MAX_REASON = 300;

/** What one attempt can cost at most, in requests to GitHub, with its cleaning up and checks. */
const ATTEMPT_COST = 20;

function refused(refusal: Omit<Refusal, "reason">, reason = ""): Response {
  log("publish_refused");
  return problem("publish_refused", {
    ...refusal,
    reason: reason.replace(/\s+/g, " ").trim().slice(0, MAX_REASON),
  });
}

/** `check`: whether the person can publish, asked after GitHub said no. */
function refusedBy(
  check: Exclude<Awaited<ReturnType<typeof checkPublishing>>, Response>,
  { message }: ApiFailure,
): Response {
  const refusal =
    "refusal" in check ? check.refusal : { cause: "rules" as const, ownerIs: check.ownerIs };
  return refused(refusal, message);
}

/** Publishes `change`. Null means it worked. */
export async function publishChange(
  context: RepositoryContext,
  change: Change,
): Promise<Response | null> {
  let way: Publishing = context.repository.publishing ?? "direct";
  let mergeMethods = context.repository.mergeMethods ?? ["squash", "rebase", "merge"];
  let checked = false;
  if (context.repository.access === "read") {
    // Read-only when the list was last fetched. GitHub says why, or that an
    // owner has changed it since.
    const check = await checkPublishing(context);
    if (check instanceof Response) return check;
    if ("refusal" in check) return refused(check.refusal);
    way = check.allowed.publishing;
    mergeMethods = check.allowed.mergeMethods;
  }

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (context.github.remaining < ATTEMPT_COST) break;
    const snapshot = await takeSnapshot(context, change.look);
    let outcome: Outcome;
    if (!snapshot.ok) outcome = snapshot;
    else if (snapshot.value) {
      const plan = change.plan(snapshot.value);
      if (plan === "done") return null;
      if (typeof plan === "string") return problem(plan);
      const commit = await makeCommit(context, change, plan, snapshot.value);
      if (!commit.ok) outcome = commit;
      else if (way === "direct") {
        outcome = await publishDirectly(context, change, snapshot.value, commit.value);
      } else {
        outcome = await publishThroughPullRequest(
          context,
          change,
          snapshot.value,
          commit.value,
          mergeMethods,
        );
      }
    } else {
      // No such branch. It was renamed, or the repository is empty.
      const other = await problemWithRepository(context);
      if (other) return other;
      if (typeof change.first === "string") return problem(change.first);
      outcome = await publishFirst(context, change.message, change.first);
    }

    if (outcome === "published") return null;
    if (outcome === "again") continue;
    if (!isRefusal(outcome)) return troubleWith(outcome, context);

    const check = await checkPublishing(context);
    if (check instanceof Response) return check;
    if ("allowed" in check && !checked && check.allowed.publishing !== way) {
      // The rules changed to the other way of publishing, which also works.
      checked = true;
      way = check.allowed.publishing;
      mergeMethods = check.allowed.mergeMethods;
      continue;
    }
    return refusedBy(check, outcome);
  }
  // Others kept publishing at the same moment. Trying again will work.
  return problem("github_unavailable");
}

/**
 * `done` means the document is already exactly this, for example when an earlier
 * try worked but its answer never arrived. Publishing it again would add a
 * second change.
 */
function planSave(
  { path, text, base, version }: { path: string; text: string; base: string | null; version: string },
  { entries }: Snapshot,
): Plan {
  const name = nameOf(path);
  const current = entries?.find((e) => e.name === name);
  if (current?.type === "blob" && current.oid === version) return "done";
  if (base === null) {
    if (entries?.some((e) => sameName(e.name, name))) return "name_taken";
  } else {
    const file = findFile(entries, name);
    if (!file) return "document_moved";
    if (file.oid !== base) return "document_changed";
  }
  return { files: [{ path, mode: current ? fileMode(current) : "100644", type: "blob", content: text }] };
}

/**
 * Stores texts in the repository without changing any document. Nothing uses them
 * until a move that names them is published, and git removes those never used.
 */
async function storeTexts(context: RepositoryContext): Promise<Response> {
  const { github, repository, request } = context;
  const sent = await readJson<StoreTextsRequest>(request);
  const texts: unknown = sent?.texts;
  if (!Array.isArray(texts) || !texts.length || texts.length > MAX_TEXTS) {
    return problem("text_not_readable");
  }
  if (!texts.every((text) => typeof text === "string")) return problem("text_not_readable");
  const made = await github.change("POST", `${repositoryPath(repository)}/git/trees`, {
    tree: texts.map((content, i) => ({ path: `${i}`, mode: "100644", type: "blob", content })),
  });
  if (made.ok) return new Response(null, { status: 204 });
  if (!isRefusal(made)) return troubleWith(made, context);
  const check = await checkPublishing(context);
  return check instanceof Response ? check : refusedBy(check, made);
}

async function saveDocument(context: RepositoryContext): Promise<Response> {
  const { request, url } = context;
  const path = url.searchParams.get("path") ?? "";
  if (!isDocumentPath(path)) return problem("path_not_allowed");
  const base = url.searchParams.get("base");
  if (base !== null && !VERSION.test(base)) return problem("text_not_readable");
  const content = new Uint8Array(await request.arrayBuffer());
  let text: string;
  try {
    // Keeps the invisible mark some files start with, so the file stays the same.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(content);
  } catch {
    return problem("text_not_readable");
  }
  const version = await gitVersion(content);
  const failed = await publishChange(context, {
    message: `Docs: ${base === null ? "create" : "update"} ${path}`,
    look: { folder: folderOf(path) },
    plan: (snapshot) => planSave({ path, text, base, version }, snapshot),
    first: base === null ? { path, text } : "document_moved",
  });
  if (failed) return failed;
  await endNotice(context, path);
  return Response.json({ version } satisfies PublishAnswer);
}

export const publishRoutes: Route[] = [
  {
    method: "PUT",
    path: "/api/document",
    access: "repository",
    // publishChange() checks write access itself, with GitHub, so that a refusal
    // can say why (spec section 4.3).
    needs: "read",
    handle: saveDocument,
  },
  {
    method: "POST",
    path: "/api/documents/store",
    access: "repository",
    // GitHub checks write access itself, and a refusal can then say why.
    needs: "read",
    handle: storeTexts,
  },
];
