/** Listing a repository's documents and reading one (spec sections 3.4, 4.2 and 5.4). */
import type { TreeAnswer } from "../../shared/api";
import { isDocumentPath, markedFolder } from "../../shared/paths";
import { problem } from "./http";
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

async function listDocuments(context: RepositoryContext): Promise<Response> {
  const { github, repository } = context;
  const result = await github.get<GitHubTree>(
    `${repositoryPath(repository)}/git/trees/${branchRef(repository)}?recursive=1`,
  );
  const answer: TreeAnswer = {
    repository: view(repository),
    documents: [],
    folders: [],
    complete: true,
  };
  if (!result.ok) {
    // GitHub answers 409 for a repository with nothing in it yet.
    if (result.reason === "conflict") return Response.json(answer);
    if (result.reason !== "gone") return apiProblemResponse(result.reason, context);
    return (await problemWithRepository(context)) ?? problem("github_unavailable");
  }
  for (const { path, mode, type } of result.value.tree) {
    if (type !== "blob" || mode === SYMBOLIC_LINK) continue;
    if (isDocumentPath(path)) answer.documents.push(path);
    else {
      const folder = markedFolder(path);
      if (folder) answer.folders.push(folder);
    }
  }
  answer.complete = !result.value.truncated;
  return Response.json(answer);
}

/** The document exactly as it is stored, passed on without being read here. */
async function readDocument(context: RepositoryContext): Promise<Response> {
  const { github, repository, url } = context;
  const path = url.searchParams.get("path") ?? "";
  if (!isDocumentPath(path)) return problem("path_not_allowed");
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const result = await github.raw(
    `${repositoryPath(repository)}/contents/${encoded}?ref=${branchRef(repository)}`,
  );
  if (!result.ok) {
    if (result.reason !== "gone") return apiProblemResponse(result.reason, context);
    return (await problemWithRepository(context)) ?? problem("document_not_found");
  }
  return new Response(result.value, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export const documentRoutes: Route[] = [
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
];
