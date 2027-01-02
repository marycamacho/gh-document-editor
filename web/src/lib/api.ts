/** Every request the web app makes. All of them go to the app's own service. */
import type {
  AddedAnswer,
  CanPublishAnswer,
  ChangeAnswer,
  EditingAnswer,
  FilesAnswer,
  LinkChanges,
  ProblemAnswer,
  ProblemCode,
  PublishAnswer,
  ReadTextsRequest,
  Refusal,
  RepositoriesAnswer,
  SessionAnswer,
  StartEditingAnswer,
  StoreTextsRequest,
  TextsAnswer,
  TreeAnswer,
} from "../../../shared/api";

/** A problem with a message the person can read. */
export class Problem extends Error {
  constructor(
    message: string,
    readonly code: ProblemCode | "no_connection" = "unexpected",
    /** Set when only an owner or admin of the repository can solve it. */
    readonly refusal?: Refusal,
  ) {
    super(message);
  }
}

const noConnection = () =>
  new Problem("Cannot connect. Check your internet connection and try again.", "no_connection");

const APP_HEADER = { "X-Wordwell": "1" };
const CHANGE: RequestInit = { method: "POST", headers: APP_HEADER };

async function send(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw noConnection();
  }
  if (response.ok) return response;
  let answer: ProblemAnswer;
  try {
    answer = (await response.json()) as ProblemAnswer;
  } catch {
    // Not from our service, for example an error page from the host.
    throw new Problem("Something went wrong on our side. Try again in a minute.");
  }
  throw new Problem(answer.message, answer.error, answer.refusal);
}

/** The whole answer. The connection can also drop while it is arriving. */
async function receive<T>(response: Response, read: (response: Response) => Promise<T>) {
  try {
    return await read(response);
  } catch {
    throw noConnection();
  }
}

const ask = async <T>(path: string, init?: RequestInit) =>
  receive(await send(path, init), (response) => response.json() as Promise<T>);

/** Asks again while the service is still checking rules. The last answer counts. */
async function untilChecked<T extends { checking: boolean }>(
  first: () => Promise<T>,
  next = first,
): Promise<T> {
  let answer = await first();
  while (answer.checking) answer = await next();
  return answer;
}

const query = (values: Record<string, string>) => new URLSearchParams(values).toString();

export const getSession = () => ask<SessionAnswer>("/api/session");

export async function signOut(): Promise<void> {
  await send("/auth/sign-out", CHANGE);
}

const repositories = () => ask<RepositoriesAnswer>("/api/repositories");

export const getRepositories = () => untilChecked(repositories);

export const refreshRepositories = () =>
  untilChecked(
    () => ask<RepositoriesAnswer>("/api/repositories/refresh", CHANGE),
    repositories,
  );

export const getAdded = (installationId: string) =>
  untilChecked(() =>
    ask<AddedAnswer>(`/api/repositories/added?${query({ installation_id: installationId })}`),
  );

export const getTree = (repository: string) => ask<TreeAnswer>(`/api/tree?${query({ repository })}`);

const getContent = async (address: string) =>
  receive(await send(address), async (response) => new Uint8Array(await response.arrayBuffer()));

/** The document's content, byte for byte. */
export const getDocument = (repository: string, path: string) =>
  getContent(`/api/document?${query({ repository, path })}`);

/** The same for an earlier version, by git's identifier for it. */
export const getVersion = (repository: string, version: string) =>
  getContent(`/api/document/version?${query({ repository, version })}`);

export const getLastChange = (repository: string, path: string) =>
  ask<ChangeAnswer>(`/api/document/change?${query({ repository, path })}`);

export const getEditing = async (repository: string) =>
  (await ask<EditingAnswer>(`/api/editing?${query({ repository })}`)).editors;

/** `anyway`: also when someone else is editing it. */
export const startEditing = (repository: string, path: string, anyway: boolean) =>
  ask<StartEditingAnswer>(
    `/api/editing?${query({ repository, path, ...(anyway ? { anyway: "1" } : {}) })}`,
    CHANGE,
  );

/** Also arrives when the page is closing. */
export async function stopEditing(repository: string, path: string): Promise<void> {
  await send(`/api/editing?${query({ repository, path })}`, {
    method: "DELETE",
    headers: APP_HEADER,
    keepalive: true,
  });
}

export const canPublish = async (repository: string) =>
  (await ask<CanPublishAnswer>(`/api/can-publish?${query({ repository })}`)).canPublish;

/** `base`: the version the edit started from, or null for a new document. */
export const publish = (repository: string, path: string, text: string, base: string | null) =>
  ask<PublishAnswer>(
    `/api/document?${query({ repository, path, ...(base === null ? {} : { base }) })}`,
    { method: "PUT", headers: APP_HEADER, body: text },
  );

const changeWith = (body: LinkChanges | ReadTextsRequest | StoreTextsRequest): RequestInit => ({
  ...CHANGE,
  body: JSON.stringify(body),
});

/** Every file and folder, also those the app does not show. */
export const getFiles = (repository: string) =>
  ask<FilesAnswer>(`/api/files?${query({ repository })}`);

/** The texts of many documents, in the same order. Null if GitHub has no text for one. */
export async function readTexts(repository: string, versions: string[]): Promise<(string | null)[]> {
  const { data, errors } = await ask<TextsAnswer>(
    `/api/documents/read?${query({ repository })}`,
    changeWith({ versions }),
  );
  const texts = data?.repository;
  // GitHub reports these problems inside an answer that looks like a success.
  if (errors?.some((e) => e.type === "RATE_LIMITED")) {
    throw new Problem(
      "GitHub is asking us to slow down. Try again in a minute.",
      "github_rate_limited",
    );
  }
  if (errors?.length || !texts) {
    throw new Problem("GitHub is not responding. Try again in a minute.", "github_unavailable");
  }
  return versions.map((_, i) => texts[`t${i}`]?.text ?? null);
}

/** Stores texts for a move that is published after this. No document changes yet. */
export async function storeTexts(repository: string, texts: string[]): Promise<void> {
  await send(`/api/documents/store?${query({ repository })}`, changeWith({ texts }));
}

/** Renames or moves. `base`: the version the person sees. Returns the version it has now. */
export const moveDocument = (
  repository: string,
  path: string,
  to: string,
  base: string,
  links: LinkChanges,
) =>
  ask<PublishAnswer>(
    `/api/document/move?${query({ repository, path, to, base })}`,
    changeWith(links),
  );

const DELETE: RequestInit = { method: "DELETE", headers: APP_HEADER };

/** Only if `base`, the version the person sees, is still the published one. */
export async function deleteDocument(repository: string, path: string, base: string): Promise<void> {
  await send(`/api/document?${query({ repository, path, base })}`, DELETE);
}

export async function createFolder(repository: string, path: string): Promise<void> {
  await send(`/api/folder?${query({ repository, path })}`, CHANGE);
}

export async function renameFolder(
  repository: string,
  path: string,
  to: string,
  links: LinkChanges,
): Promise<void> {
  await send(`/api/folder/rename?${query({ repository, path, to })}`, changeWith(links));
}

/** Only if it is empty. */
export async function deleteFolder(repository: string, path: string): Promise<void> {
  await send(`/api/folder?${query({ repository, path })}`, DELETE);
}
