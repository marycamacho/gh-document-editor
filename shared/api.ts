/**
 * What the service sends the web app. Both sides import these types, so a change
 * to an answer that only one side knows about does not compile.
 */
export type Access = "read" | "write";

/** Only usable repositories are ever sent (spec section 3.3). */
export interface RepositoryView {
  owner: string;
  name: string;
  access: Access;
}

/** GET /api/session */
export interface SessionAnswer {
  login: string;
  name: string;
}

/** GET /api/repositories and POST /api/repositories/refresh */
export interface RepositoriesAnswer {
  repositories: RepositoryView[];
  /** Some rules checks are left. Ask again. */
  checking: boolean;
  /** Some repositories could not be listed or checked. */
  incomplete: boolean;
}

export interface UnusableRepository {
  owner: string;
  name: string;
  /** Where its owner or an admin can remove Wordwell from it on GitHub. */
  removeUrl: string;
}

/** GET /api/repositories/added */
export interface AddedAnswer {
  /** False when there was no earlier list, so Wordwell cannot tell which are new. */
  known: boolean;
  added: RepositoryView[];
  unusable: UnusableRepository[];
  checking: boolean;
  incomplete: boolean;
}

/** GET /api/tree */
export interface TreeAnswer {
  repository: RepositoryView;
  /** Paths of the markdown documents. */
  documents: string[];
  /** Folders made with the app. They can be empty, so no document path shows them. */
  folders: string[];
  /** False when the repository is too large for GitHub to list in full. */
  complete: boolean;
}

export type ProblemCode =
  | "not_found"
  | "request_blocked"
  | "signed_out"
  | "too_many_requests"
  | "github_rate_limited"
  | "github_unavailable"
  | "repository_not_found"
  | "repository_not_checked"
  | "installation_not_found"
  | "repository_unusable"
  | "read_only"
  | "too_many_repositories"
  | "document_not_found"
  | "path_not_allowed"
  | "unexpected";

/** Every answer that is not a success. */
export interface ProblemAnswer {
  error: ProblemCode;
  message: string;
}
