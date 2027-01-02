/** Listing a repository's documents and reading one (spec sections 3.4, 4.2, 4.5 and 5.4). */
import {
  type ChangeAnswer,
  MAX_TEXTS,
  type ReadTextsRequest,
  type TreeAnswer,
} from "../../shared/api";
import { folderOf, isDocumentPath, markedFolder, VERSION } from "../../shared/paths";
import { problem, readJson } from "./http";
import {
  apiProblemResponse,
  problemWithRepository,
  type Repository,
  repositoryPath,
  view,
} from "./repositories";
import type { RepositoryContext, Route } from "./router";

/** Written in full, so a tag with the same name as the branch is never read instead. */
const branchRef = ({ defaultBranch }: Repository) =>
  encodeURIComponent(`refs/heads/${defaultBranch}`);

const SYMBOLIC_LINK = "120000";

interface GitHubTree {
  truncated: boolean;
  tree: { path: string; mode: string; type: string }[];
}

/**
 * Counts the files the app does not show in each folder that it does show. One in
 * a folder that is not shown counts for the closest folder above it that is.
 */
function countOtherFiles(hidden: string[], { documents, folders }: TreeAnswer) {
  const shown = new Set<string>([""]);
  for (const path of [...documents.map(folderOf), ...folders]) {
    for (let folder = path; !shown.has(folder); folder = folderOf(folder)) shown.add(folder);
  }
  const counts = new Map<string, number>();
  for (const path of hidden) {
    let folder = folderOf(path);
    while (!shown.has(folder)) folder = folderOf(folder);
    if (folder) counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

async function listDocuments(context: RepositoryContext): Promise<Response> {
  const { github, repository } = context;
  const result = await github.get<GitHubTree>(
    `${repositoryPath(repository)}/git/trees/${branchRef(repository)}?recursive=1`,
  );
  const answer: TreeAnswer = {
    repository: view(repository),
    documents: [],
    folders: [],
    otherFiles: {},
    complete: true,
  };
  if (!result.ok) {
    // GitHub answers 409 for a repository with nothing in it yet.
    if (result.reason === "conflict") return Response.json(answer);
    if (result.reason !== "gone") return apiProblemResponse(result.reason, context);
    return (await problemWithRepository(context)) ?? problem("github_unavailable");
  }
  const hidden: string[] = [];
  for (const { path, mode, type } of result.value.tree) {
    if (type === "tree") continue;
    const isFile = type === "blob" && mode !== SYMBOLIC_LINK;
    const folder = isFile ? markedFolder(path) : null;
    if (folder) answer.folders.push(folder);
    else if (isFile && isDocumentPath(path)) answer.documents.push(path);
    else hidden.push(path);
  }
  answer.otherFiles = countOtherFiles(hidden, answer);
  answer.complete = !result.value.truncated;
  return Response.json(answer);
}

/** Never as HTML: opening the address directly must not run anything in it. */
const asText = (content: ReadableStream | null) =>
  new Response(content, { headers: { "Content-Type": "text/plain; charset=utf-8" } });

/** The document exactly as it is stored, passed on without being read here. */
async function readDocument(context: RepositoryContext): Promise<Response> {
  const { github, repository, url } = context;
  const path = url.searchParams.get("path") ?? "";
  if (!isDocumentPath(path)) return problem("path_not_allowed");
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const result = await github.raw(
    `${repositoryPath(repository)}/contents/${encoded}?ref=${branchRef(repository)}`,
    true,
  );
  if (!result.ok) {
    if (result.reason !== "gone") return apiProblemResponse(result.reason, context);
    return (await problemWithRepository(context)) ?? problem("document_not_found");
  }
  return asText(result.value);
}

/** An earlier version of a document, which an edit started from. */
async function readVersion(context: RepositoryContext): Promise<Response> {
  const { github, repository, url } = context;
  const version = url.searchParams.get("version") ?? "";
  if (!VERSION.test(version)) return problem("document_not_found");
  const result = await github.raw(`${repositoryPath(repository)}/git/blobs/${version}`, false);
  if (!result.ok) {
    if (result.reason !== "gone") return apiProblemResponse(result.reason, context);
    return (await problemWithRepository(context)) ?? problem("document_not_found");
  }
  return asText(result.value);
}

/** Passed on as it is. It can be large, and the browser needs all of it. */
const asJson = (content: ReadableStream | null) =>
  new Response(content, { headers: { "Content-Type": "application/json; charset=utf-8" } });

/** Every file, so the browser can tell which links point to one (spec section 4.9). */
async function listFiles(context: RepositoryContext): Promise<Response> {
  const { github, repository } = context;
  const result = await github.passOn(
    `${repositoryPath(repository)}/git/trees/${branchRef(repository)}?recursive=1`,
  );
  if (result.ok) return asJson(result.value);
  if (result.reason !== "gone") return apiProblemResponse(result.reason, context);
  return (await problemWithRepository(context)) ?? problem("github_unavailable");
}

/** The text of many documents at once, because one request for each would be too many. */
async function readTexts(context: RepositoryContext): Promise<Response> {
  const { github, repository, request } = context;
  const asked = await readJson<ReadTextsRequest>(request);
  const versions: unknown = asked?.versions;
  if (!Array.isArray(versions) || !versions.length || versions.length > MAX_TEXTS) {
    return problem("document_not_found");
  }
  // They become part of the query, so each has to be an identifier and nothing else.
  const isVersion = (v: unknown): v is string => typeof v === "string" && VERSION.test(v);
  if (!versions.every(isVersion)) return problem("document_not_found");
  const texts = versions.map((v, i) => `t${i}: object(oid: "${v}") { ... on Blob { text } }`);
  const result = await github.passOnGraphql(
    `query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) { ${texts.join(" ")} }
    }`,
    { owner: repository.owner, name: repository.name },
  );
  return result.ok ? asJson(result.value) : apiProblemResponse(result.reason, context);
}

interface GitHubCommit {
  /** The name and time recorded with the change itself. */
  commit: { author: { name?: string } | null; committer: { date?: string } | null };
  /** The GitHub account, if GitHub knows whose change it is. */
  author: { id?: number; login?: string } | null;
}

/** Who changed the document last, and when. */
async function readLastChange(context: RepositoryContext): Promise<Response> {
  const { github, person, repository, url } = context;
  const path = url.searchParams.get("path") ?? "";
  if (!isDocumentPath(path)) return problem("path_not_allowed");
  const query = `path=${encodeURIComponent(path)}&sha=${branchRef(repository)}&per_page=1`;
  const result = await github.get<GitHubCommit[]>(`${repositoryPath(repository)}/commits?${query}`);
  if (!result.ok) {
    if (result.reason !== "gone") return apiProblemResponse(result.reason, context);
    return (await problemWithRepository(context)) ?? problem("document_not_found");
  }
  const [last] = result.value;
  if (!last) return problem("document_not_found");
  return Response.json({
    name: last.commit.author?.name || last.author?.login || null,
    you: last.author?.id === person.id,
    at: last.commit.committer?.date ?? null,
  } satisfies ChangeAnswer);
}

export const documentRoutes: Route[] = [
  {
    method: "GET",
    path: "/api/files",
    access: "repository",
    needs: "read",
    handle: listFiles,
  },
  {
    // Changes nothing. It is a POST because the list is too long for an address.
    method: "POST",
    path: "/api/documents/read",
    access: "repository",
    needs: "read",
    handle: readTexts,
  },
  {
    method: "GET",
    path: "/api/tree",
    access: "repository",
    needs: "read",
    handle: listDocuments,
  },
  {
    method: "GET",
    path: "/api/document",
    access: "repository",
    needs: "read",
    handle: readDocument,
  },
  {
    method: "GET",
    path: "/api/document/version",
    access: "repository",
    needs: "read",
    handle: readVersion,
  },
  {
    method: "GET",
    path: "/api/document/change",
    access: "repository",
    needs: "read",
    handle: readLastChange,
  },
];
