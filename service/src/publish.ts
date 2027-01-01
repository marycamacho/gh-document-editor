/**
 * Publishing a document (spec sections 3.3, 4.3, 4.6 and 5.4). One publish adds
 * one change to the default branch, never by force, or adds nothing at all.
 */
import type { ProblemCode, PublishAnswer, Refusal } from "../../shared/api";
import { isDocumentPath, VERSION } from "../../shared/paths";
import { randomId } from "./crypto";
import type { ApiFailure, ApiResult } from "./github-api";
import { endNotice } from "./editing";
import { problem } from "./http";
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

interface Edit {
  path: string;
  folder: string;
  name: string;
  text: string;
  /** Git's identifier for the content the person started from. Null for a new document. */
  base: string | null;
  /** The same for the content to publish. */
  version: string;
  message: string;
}

/** The default branch as it is now. */
interface Snapshot {
  head: string;
  tree: string;
  /** What is in the document's folder. Empty if there is no such folder. */
  entries: { name: string; oid: string; type: string; mode: number }[];
  /** The merge methods the repository's settings allow. */
  mergeMethods: MergeMethod[];
}

/** `again`: the branch changed in between, so nothing was published. */
type Outcome = "published" | "again" | ApiFailure;

const SNAPSHOT_QUERY = `query($owner: String!, $name: String!, $ref: String!, $folder: String!) {
  repository(owner: $owner, name: $name) {
    squashMergeAllowed
    rebaseMergeAllowed
    mergeCommitAllowed
    ref(qualifiedName: $ref) { target { oid ... on Commit { tree { oid } } } }
    folder: object(expression: $folder) {
      ... on Tree { entries { name oid type mode } }
    }
  }
}`;

/** Null when the branch does not exist, as in a repository with nothing in it yet. */
async function takeSnapshot(
  { github, repository }: RepositoryContext,
  folder: string,
): Promise<ApiResult<Snapshot | null>> {
  const ref = `refs/heads/${repository.defaultBranch}`;
  const result = await github.graphql<{
    repository: {
      squashMergeAllowed: boolean;
      rebaseMergeAllowed: boolean;
      mergeCommitAllowed: boolean;
      ref: { target: { oid: string; tree: { oid: string } } } | null;
      folder: { entries?: Snapshot["entries"] } | null;
    } | null;
  }>(SNAPSHOT_QUERY, {
    owner: repository.owner,
    name: repository.name,
    ref,
    folder: `${ref}:${folder}`,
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
    value: { head, tree: tree.oid, entries: found.folder?.entries ?? [], mergeMethods },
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
const sameName = (a: string, b: string) =>
  a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

const SYMBOLIC_LINK = 0o120000;
const EXECUTABLE = 0o100755;

/**
 * Whether the edit can go on top of `snapshot`. `done` means the document is
 * already exactly this, for example when an earlier try worked but its answer
 * never arrived. Publishing it again would add a second change.
 */
function compare(edit: Edit, { entries }: Snapshot): "done" | "ready" | ProblemCode {
  const current = entries.find((e) => e.name === edit.name);
  if (current?.type === "blob" && current.oid === edit.version) return "done";
  if (edit.base === null) {
    return entries.some((e) => sameName(e.name, edit.name)) ? "name_taken" : "ready";
  }
  if (current?.type !== "blob" || current.mode === SYMBOLIC_LINK) return "document_moved";
  return current.oid === edit.base ? "ready" : "document_changed";
}

/** Saves the document as a new commit that no branch has yet. */
async function makeCommit(
  { github, repository }: RepositoryContext,
  edit: Edit,
  { head, tree, entries }: Snapshot,
): Promise<ApiResult<string>> {
  const git = `${repositoryPath(repository)}/git`;
  const executable = entries.find((e) => e.name === edit.name)?.mode === EXECUTABLE;
  const newTree = await github.change<{ sha: string }>("POST", `${git}/trees`, {
    base_tree: tree,
    tree: [
      { path: edit.path, mode: executable ? "100755" : "100644", type: "blob", content: edit.text },
    ],
  });
  if (!newTree.ok) return newTree;
  const commit = await github.change<{ sha: string }>("POST", `${git}/commits`, {
    message: edit.message,
    tree: newTree.value.sha,
    parents: [head],
  });
  return commit.ok ? { ok: true, value: commit.value.sha } : commit;
}

/** Whether the branch is no longer at `head`. */
async function hasMoved(context: RepositoryContext, edit: Edit, head: string) {
  const now = await takeSnapshot(context, edit.folder);
  return now.ok ? { ok: true as const, value: now.value?.head !== head } : now;
}

/** GitHub said no to the change itself, rather than having trouble or asking us to wait. */
const isRefusal = ({ reason }: ApiFailure) =>
  ["gone", "conflict", "refused", "forbidden", "plan_required"].includes(reason);

async function publishDirectly(
  context: RepositoryContext,
  edit: Edit,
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
  const changed = await hasMoved(context, edit, head);
  if (!changed.ok) return changed;
  return changed.value ? "again" : moved;
}

/** Merges the pull request, if the branch is still where it was. */
async function merge(
  context: RepositoryContext,
  edit: Edit,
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
    const changed = await hasMoved(context, edit, head);
    if (!changed.ok) return changed;
    if (changed.value) return "again";
    const merged = await github.change("PUT", `${pull}/merge`, {
      sha: commit,
      merge_method: method,
      ...(method === "rebase" ? {} : { commit_title: edit.message, commit_message: "" }),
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

/** Opens a pull request, merges it at once, and leaves no branch behind either way. */
async function publishThroughPullRequest(
  context: RepositoryContext,
  edit: Edit,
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
      title: edit.message,
      head: branch,
      base: repository.defaultBranch,
    });
    if (opened.ok) {
      pull = `${repo}/pulls/${opened.value.number}`;
      outcome = await merge(context, edit, snapshot, pull, commit, method);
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

/** The first document in a repository with nothing in it. There is no branch to add to yet. */
async function publishFirst(
  { github, repository }: RepositoryContext,
  edit: Edit,
): Promise<Outcome> {
  const path = edit.path.split("/").map(encodeURIComponent).join("/");
  const bytes = new TextEncoder().encode(edit.text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  const made = await github.change("PUT", `${repositoryPath(repository)}/contents/${path}`, {
    message: edit.message,
    content: btoa(binary),
    branch: repository.defaultBranch,
  });
  return made.ok ? "published" : made;
}

/** What the web app sent, or the problem with it. */
async function readEdit({ request, url }: RepositoryContext): Promise<Edit | ProblemCode> {
  const path = url.searchParams.get("path") ?? "";
  if (!isDocumentPath(path)) return "path_not_allowed";
  const base = url.searchParams.get("base");
  if (base !== null && !VERSION.test(base)) return "text_not_readable";
  const content = new Uint8Array(await request.arrayBuffer());
  let text: string;
  try {
    // Keeps the invisible mark some files start with, so the file stays the same.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(content);
  } catch {
    return "text_not_readable";
  }
  const slash = path.lastIndexOf("/");
  return {
    path,
    folder: path.slice(0, Math.max(slash, 0)),
    name: path.slice(slash + 1),
    text,
    base,
    version: await gitVersion(content),
    message: `Docs: ${base === null ? "create" : "update"} ${path}`,
  };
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
const ATTEMPT_COST = 18;

function refused(refusal: Omit<Refusal, "reason">, reason = ""): Response {
  log("publish_refused");
  return problem("publish_refused", {
    ...refusal,
    reason: reason.replace(/\s+/g, " ").trim().slice(0, MAX_REASON),
  });
}

async function publish(context: RepositoryContext): Promise<Response> {
  const edit = await readEdit(context);
  if (typeof edit === "string") return problem(edit);
  const done = async () => {
    await endNotice(context, edit.path);
    return Response.json({ version: edit.version } satisfies PublishAnswer);
  };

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
    const snapshot = await takeSnapshot(context, edit.folder);
    let outcome: Outcome;
    if (!snapshot.ok) outcome = snapshot;
    else if (snapshot.value) {
      const state = compare(edit, snapshot.value);
      if (state === "done") return done();
      if (state !== "ready") return problem(state);
      const commit = await makeCommit(context, edit, snapshot.value);
      if (!commit.ok) outcome = commit;
      else if (way === "direct") {
        outcome = await publishDirectly(context, edit, snapshot.value, commit.value);
      } else {
        outcome = await publishThroughPullRequest(
          context,
          edit,
          snapshot.value,
          commit.value,
          mergeMethods,
        );
      }
    } else {
      // No such branch. It was renamed, or the repository is empty.
      const other = await problemWithRepository(context);
      if (other) return other;
      if (edit.base !== null) return problem("document_moved");
      outcome = await publishFirst(context, edit);
    }

    if (outcome === "published") return done();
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
    const refusal =
      "refusal" in check ? check.refusal : { cause: "rules" as const, ownerIs: check.ownerIs };
    return refused(refusal, outcome.message);
  }
  // Others kept publishing at the same moment. Trying again will work.
  return problem("github_unavailable");
}

export const publishRoutes: Route[] = [
  {
    method: "PUT",
    path: "/api/document",
    access: "repository",
    // publish() checks write access itself, with GitHub, so that a refusal can
    // say why (spec section 4.3).
    needs: "read",
    handle: publish,
  },
];
