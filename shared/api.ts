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
  /**
   * How many files the app does not show are in a folder, by the closest folder
   * that it does show. Folders with none are left out.
   */
  otherFiles: Record<string, number>;
  /** False when the repository is too large for GitHub to list in full. */
  complete: boolean;
}

/** GET /api/can-publish */
export interface CanPublishAnswer {
  canPublish: boolean;
}

/** Someone other than the person asking, who is editing a document. */
export interface EditorView {
  path: string;
  name: string;
  /** When they started, in milliseconds since 1970. */
  since: number;
}

/** GET /api/editing */
export interface EditingAnswer {
  editors: EditorView[];
}

/** POST /api/editing */
export interface StartEditingAnswer {
  /** Who else is editing this document. Without `anyway`, no notice was added if there is anyone. */
  others: EditorView[];
  /** The person already had a notice, for example from another device. */
  alreadyEditing: boolean;
}

/** GET /api/document/change */
export interface ChangeAnswer {
  /** Who made the last change, if GitHub knows. */
  name: string | null;
  /** It was the person asking. */
  you: boolean;
  /** When, as GitHub writes it. */
  at: string | null;
}

/** One entry in GitHub's list of a repository's files. */
export interface FileEntry {
  path: string;
  /** Git's way to write what kind of file it is, for example "100644". */
  mode: string;
  type: "blob" | "tree" | "commit";
  /** Git's identifier for its content. */
  sha: string;
  /** In bytes. Only files have one. */
  size?: number;
}

/**
 * GET /api/files: every file and folder, also those the app does not show. Links
 * can point to them. This is GitHub's own answer, passed on without being read.
 */
export interface FilesAnswer {
  /** Says which state of the repository this is. */
  sha: string;
  tree: FileEntry[];
  /** The repository is too large for GitHub to list in full. */
  truncated: boolean;
}

/** How many documents one request can read or store. */
export const MAX_TEXTS = 100;

/** POST /api/documents/read */
export interface ReadTextsRequest {
  /** Git's identifiers for the content to read. */
  versions: string[];
}

/** The answer: GitHub's own, passed on without being read. `t0` is the first text asked for. */
export interface TextsAnswer {
  data?: { repository: Record<`t${number}`, { text: string | null } | null> | null } | null;
  errors?: { type?: string }[];
}

/** POST /api/documents/store */
export interface StoreTextsRequest {
  texts: string[];
}

/** A document whose links change because something moves. Its new text is already stored. */
export interface ChangedDocument {
  /** Where it is after the move. */
  path: string;
  /** Git's identifier for its new text. */
  version: string;
  /** Git records whether a file can be run. That stays as it was. */
  executable: boolean;
}

/** POST /api/document/move and /api/folder/rename */
export interface LinkChanges {
  /**
   * `sha` of the FilesAnswer that the changes were worked out from. Nothing is
   * published if the repository is different by then. Null when links were not looked at.
   */
  seen: string | null;
  documents: ChangedDocument[];
}

/** PUT /api/document and POST /api/document/move */
export interface PublishAnswer {
  /** Git's identifier for the document's content as it is now published. */
  version: string;
}

/**
 * Why GitHub will not take a change until an owner or admin acts (spec section 4.3).
 * The web app turns it into a message for them.
 */
export interface Refusal {
  cause: "rules" | "access" | "archived";
  ownerIs: "person" | "organization";
  /** GitHub's own words, or "" if it gave none. */
  reason: string;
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
  | "text_not_readable"
  | "document_changed"
  | "document_moved"
  | "document_changed_not_deleted"
  | "name_taken"
  | "folder_name_taken"
  | "folder_not_found"
  | "folder_not_empty"
  | "repository_changed"
  | "publish_refused"
  | "unexpected";

/** Every answer that is not a success. */
export interface ProblemAnswer {
  error: ProblemCode;
  message: string;
  /** Only with `publish_refused`. */
  refusal?: Refusal;
}
