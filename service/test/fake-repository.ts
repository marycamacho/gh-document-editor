/** A pretend repository on GitHub, for testing what the service publishes. */
import { expect } from "vitest";
import type { Answer } from "./helpers";

/** Git's identifier for some content, worked out separately from the service's own code. */
export async function versionOf(text: string): Promise<string> {
  const content = new TextEncoder().encode(text);
  const all = await new Blob([`blob ${content.length}\0`, content]).arrayBuffer();
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", all))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

type Files = Record<string, { text: string; mode?: number }>;
interface Commit {
  message: string;
  files: Files;
  parent: string | null;
}

/** Every field the service sends GitHub in a change or a query. */
interface Sent {
  base_tree: string;
  tree: string;
  message: string;
  parents: string[];
  sha: string;
  force: boolean;
  ref: string;
  title: string;
  head: string;
  base: string;
  merge_method: string;
  commit_title?: string;
  content: string;
  query: string;
  variables: Record<string, string>;
}

interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree";
  content?: string;
  sha?: string | null;
}

/** A repository on GitHub, team/handbook, that stores what is published to it. */
export class FakeRepository {
  commits = new Map<string, Commit>();
  trees = new Map<string, Files>();
  /** Files GitHub has named in an answer, by their identifier. */
  private blobs = new Map<string, string>();
  branches = new Map<string, string>();
  pulls: { title: string; head: string; state: "open" | "closed"; merged: boolean }[] = [];
  push = true;
  archived = false;
  gone = false;
  ownerType = "Organization";
  rules: unknown[] = [];
  viewerCanPush = true;
  settings = { squashMergeAllowed: true, rebaseMergeAllowed: true, mergeCommitAllowed: true };
  /** Replaces or delays an answer. Gets "METHOD path" and the ordinary answer's maker. */
  intercept: (call: string, ordinary: () => Promise<Answer>) => Promise<Answer> = (_, ordinary) =>
    ordinary();
  mergeMethod: string | null = null;
  private count = 0;

  constructor(files: Record<string, string> | null) {
    if (files) this.commit(files, "Start");
  }

  /** Someone else's change to the default branch. */
  commit(files: Record<string, string>, message = "Someone else"): void {
    const parent = this.branches.get("main") ?? null;
    const before = parent ? this.commits.get(parent)!.files : {};
    const added = Object.fromEntries(Object.entries(files).map(([p, text]) => [p, { text }]));
    this.branches.set("main", this.save({ message, files: { ...before, ...added }, parent }));
  }
  get files(): Files {
    return this.commits.get(this.branches.get("main")!)!.files;
  }
  /** Messages of the commits on the default branch, oldest first. */
  get history(): string[] {
    const messages: string[] = [];
    for (let at = this.branches.get("main") ?? null; at; at = this.commits.get(at)!.parent) {
      messages.unshift(this.commits.get(at)!.message);
    }
    return messages;
  }
  private id = () => (++this.count).toString(16).padStart(40, "0");
  private save(commit: Commit): string {
    const id = this.id();
    this.commits.set(id, commit);
    return id;
  }
  private no = (status: number, message: string): Answer => ({ json: { message }, status });

  answer = async (request: Request): Promise<Answer | undefined> => {
    const url = new URL(request.url);
    const body = request.method === "GET" ? "" : await request.text();
    const call = `${request.method} ${decodeURIComponent(url.pathname)}`;
    return this.intercept(call, () => this.ordinary(call, body));
  };

  private async ordinary(call: string, text: string): Promise<Answer> {
    const body = (text ? JSON.parse(text) : {}) as Sent;
    if (call === "GET /user/installations") {
      const installation = { id: 1, account: { login: "team" }, target_type: "Organization" };
      return { json: { installations: [installation] } };
    }
    const about = {
      id: 100,
      name: "handbook",
      owner: { login: "team", type: this.ownerType },
      default_branch: "main",
      archived: this.archived,
      permissions: { push: this.push },
    };
    if (call === "GET /user/installations/1/repositories") return { json: { repositories: [about] } };
    if (call === "POST /graphql") return this.graphql(body);
    if (this.gone) return this.no(404, "Not Found");

    const path = call.replace("/repos/team/handbook", "");
    if (path === "GET ") return { json: about };
    if (path === "GET /git/trees/refs/heads/main") {
      const head = this.branches.get("main");
      return head ? { json: { sha: head, tree: [], truncated: false } } : this.no(409, "Empty");
    }
    if (path === "GET /rules/branches/main") return { json: this.rules };
    if (!this.push || this.archived) return this.no(403, "You may not push");
    if (path === "POST /git/trees") {
      const files = { ...(body.base_tree ? this.trees.get(body.base_tree)! : {}) };
      const entries = body.tree as unknown as TreeEntry[];
      for (const { path, mode, type, content, sha } of entries) {
        if (type === "tree") {
          for (const file of Object.keys(files)) if (file.startsWith(`${path}/`)) delete files[file];
          for (const [name, file] of Object.entries(this.trees.get(sha!)!)) {
            files[`${path}/${name}`] = file;
          }
        } else if (sha === null) {
          if (!files[path]) return this.no(422, "GitRPC::BadObjectState");
          delete files[path];
        } else if (sha && !this.blobs.has(sha)) {
          return this.no(422, "GitRPC::BadObjectState");
        } else files[path] = { text: content ?? this.blobs.get(sha!)!, mode: parseInt(mode, 8) };
      }
      for (const { content } of entries) {
        if (content !== undefined) this.blobs.set(await versionOf(content), content);
      }
      const sha = this.id();
      this.trees.set(sha, files);
      return { json: { sha }, status: 201 };
    }
    if (path === "POST /git/commits") {
      const [parent] = body.parents;
      const files = this.trees.get(body.tree)!;
      return { json: { sha: this.save({ message: body.message, files, parent: parent! }) } };
    }
    if (path === "PATCH /git/refs/heads/main") {
      expect(body.force).toBe(false);
      const commit = this.commits.get(body.sha)!;
      if (this.rules.length || !this.viewerCanPush) return this.no(422, "Protected branch");
      if (commit.parent !== this.branches.get("main")) {
        return this.no(422, "Update is not a fast forward");
      }
      this.branches.set("main", body.sha);
      return { json: {} };
    }
    if (path === "POST /git/refs") {
      this.branches.set(body.ref.replace("refs/heads/", ""), body.sha);
      return { json: {}, status: 201 };
    }
    if (path === "POST /pulls") {
      expect(body.base).toBe("main");
      if (body.title.length > 256) return this.no(422, "Validation Failed");
      this.pulls.push({ title: body.title, head: body.head, state: "open", merged: false });
      return { json: { number: this.pulls.length }, status: 201 };
    }
    const pull = this.pulls[Number(/\/pulls\/(\d+)/.exec(path)?.[1]) - 1];
    if (pull && path.startsWith("PUT")) {
      const commit = this.commits.get(this.branches.get(pull.head)!)!;
      this.mergeMethod = body.merge_method;
      Object.assign(pull, { state: "closed", merged: true });
      const before = this.commits.get(commit.parent!)!.files;
      const parent = this.branches.get("main")!;
      const files = { ...this.files };
      for (const [p, file] of Object.entries(commit.files)) {
        if (before[p]?.text !== file.text) files[p] = file;
      }
      for (const p of Object.keys(before)) if (!commit.files[p]) delete files[p];
      this.branches.set("main", this.save({ message: body.commit_title ?? commit.message, files, parent }));
      return { json: { merged: true } };
    }
    if (pull && path.startsWith("PATCH")) {
      expect(body).toEqual({ state: "closed" });
      pull.state = "closed";
      return { json: {} };
    }
    if (pull) return { json: { merged: pull.merged } };
    if (path.startsWith("DELETE /git/refs/heads/wordwell/")) {
      const existed = this.branches.delete(path.replace("DELETE /git/refs/heads/", ""));
      return existed ? { empty: true } : this.no(422, "Reference does not exist");
    }
    if (path.startsWith("PUT /contents/")) {
      expect(this.branches.has("main")).toBe(false);
      const bytes = Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0));
      const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
      this.commit({ [path.replace("PUT /contents/", "")]: text }, body.message);
      return { json: {}, status: 201 };
    }
    throw new Error(`Unplanned call ${call}`);
  }

  private async graphql(body: Sent): Promise<Answer> {
    const { query, variables } = body;
    if (this.gone) return { json: { data: null, errors: [{ type: "NOT_FOUND" }] } };
    if (query.includes("refUpdateRule")) {
      const refUpdateRule = this.viewerCanPush
        ? null
        : { requiredApprovingReviewCount: null, viewerCanPush: false };
      return { json: { data: { repository: { ref: { refUpdateRule } } } } };
    }
    const head = this.branches.get("main");
    if (!head) return { json: { data: { repository: { ...this.settings, ref: null } } } };
    const tree = this.id();
    this.trees.set(tree, this.files);
    const folder = await this.list(variables.folder!);
    const other = await this.list(variables.other!);
    const ref = { target: { oid: head, tree: { oid: tree } } };
    const repository = { ...this.settings, ref, folder, other };
    return { json: { data: { repository } } };
  }

  /** What is in a folder, or null if there is no such folder. */
  private async list(expression: string) {
    const folder = expression.replace("refs/heads/main:", "");
    const entries = new Map<string, { name: string; oid: string; type: string; mode: number }>();
    for (const [path, { text, mode = 0o100644 }] of Object.entries(this.files)) {
      if (folder && !path.startsWith(`${folder}/`)) continue;
      const [name = "", ...rest] = path.slice(folder ? folder.length + 1 : 0).split("/");
      if (rest.length) {
        const oid = entries.get(name)?.oid ?? this.id();
        entries.set(name, { name, oid, type: "tree", mode: 0o40000 });
        this.trees.set(oid, { ...this.trees.get(oid), [rest.join("/")]: { text, mode } });
      } else {
        const oid = await versionOf(text);
        this.blobs.set(oid, text);
        entries.set(name, { name, oid, type: "blob", mode });
      }
    }
    return entries.size || !folder ? { entries: [...entries.values()] } : null;
  }
}

export const NEEDS_PULL_REQUEST = {
  type: "pull_request",
  parameters: { required_approving_review_count: 0 },
};
export const NEEDS_APPROVAL = { type: "pull_request", parameters: { required_approving_review_count: 1 } };
