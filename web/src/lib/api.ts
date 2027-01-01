/** Every request the web app makes. All of them go to the app's own service. */
import type {
  AddedAnswer,
  ProblemAnswer,
  ProblemCode,
  RepositoriesAnswer,
  SessionAnswer,
  TreeAnswer,
} from "../../../shared/api";

/** A problem with a message the person can read. */
export class Problem extends Error {
  constructor(
    message: string,
    readonly code: ProblemCode | "no_connection" = "unexpected",
  ) {
    super(message);
  }
}

const noConnection = () =>
  new Problem("Cannot connect. Check your internet connection and try again.", "no_connection");

const CHANGE: RequestInit = { method: "POST", headers: { "X-Wordwell": "1" } };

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
  throw new Problem(answer.message, answer.error);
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

export const getDocument = async (repository: string, path: string) =>
  receive(await send(`/api/document?${query({ repository, path })}`), (response) =>
    response.text(),
  );
