// Placeholder page for the service base, the repository list and adding a
// repository. The web app replaces it.

const status = document.getElementById("status");
const signIn = document.getElementById("sign-in");
const signOut = document.getElementById("sign-out");
const repositories = document.getElementById("repositories");
const repositoriesStatus = document.getElementById("repositories-status");
const repositoryList = document.getElementById("repository-list");
const noRepositories = document.getElementById("no-repositories");
const refresh = document.getElementById("refresh");
const add = document.getElementById("add");
const addStep = document.getElementById("add-step");
const added = document.getElementById("added");
const addedStatus = document.getElementById("added-status");
const addedList = document.getElementById("added-list");

const SIGN_IN_PROBLEMS = {
  cancelled: "Sign-in was cancelled. You can try again.",
  failed: "Sign-in did not finish. Please try again.",
  unavailable: "GitHub is not responding. Try again in a minute.",
};
const NO_CONNECTION = "Cannot connect. Check your internet connection and try again.";
const UNUSABLE =
  "This repository cannot be used with Wordwell because it has rules that prevent auto-publishing. Wordwell works with repositories that allow publishing directly, or through pull requests that need no approvals and no checks.";
const NOT_ALL_CHECKED = "Some repositories could not be checked. Tap Refresh to try again.";
const CHANGE = { method: "POST", headers: { "X-Wordwell": "1" } };

/** Kept while the person signs in, if GitHub sent them back before that. */
const RETURN_KEY = "wordwell-added";

function show(message, { signedIn = false, canSignIn = !signedIn } = {}) {
  status.textContent = message;
  signIn.hidden = !canSignIn;
  signOut.hidden = !signedIn;
  repositories.hidden = !signedIn;
}

class Problem extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

/** The answer's body, or a Problem carrying the service's plain-language message. */
async function ask(path, init) {
  let response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new Problem(NO_CONNECTION);
  }
  const body = await response.json();
  if (!response.ok) throw new Problem(body.message, response.status);
  return body;
}

/** Asks again while the service is still checking rules. The last answer counts. */
async function untilChecked(first, next) {
  let body = await first();
  while (body.checking) body = await next();
  return body;
}

function item(text, detail) {
  const li = document.createElement("li");
  const name = document.createElement("span");
  name.className = "repository-name";
  name.textContent = text;
  li.append(name);
  if (detail) li.append(detail);
  return li;
}

/** `incomplete`: some could not be checked, so "no repositories yet" would be wrong. */
function showRepositories(list, incomplete) {
  repositoryList.replaceChildren(
    ...list.map((repository) => {
      if (repository.access === "write") return item(`${repository.owner}/${repository.name}`);
      const state = document.createElement("span");
      state.className = "repository-state";
      state.textContent = "Read-only";
      return item(`${repository.owner}/${repository.name}`, state);
    }),
  );
  noRepositories.hidden = list.length > 0 || incomplete;
}

/** Shows the list. Returns the problem's message if it could not be loaded, or null. */
async function loadRepositories(first) {
  repositoriesStatus.textContent = "Loading your repositories…";
  refresh.disabled = true;
  try {
    const body = await untilChecked(first, () => ask("/api/repositories"));
    repositoriesStatus.textContent = body.incomplete ? NOT_ALL_CHECKED : "";
    showRepositories(body.repositories, body.incomplete);
    return null;
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    repositoriesStatus.textContent = error.message;
    return error.message;
  } finally {
    refresh.disabled = false;
  }
}

function showUnusable({ owner, name, removeUrl }) {
  const detail = document.createElement("span");
  detail.className = "repository-state";
  const link = document.createElement("a");
  link.href = removeUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Remove Wordwell from it on GitHub";
  detail.append(`${UNUSABLE} `, link);
  return item(`${owner}/${name}`, detail);
}

/**
 * After GitHub sends the person back: what is new, and what cannot be used.
 * Says nothing when nothing is new, for example after removing a repository.
 */
async function reportAdded(installationId) {
  added.hidden = false;
  addedStatus.textContent = "Checking the repositories you added…";
  const refreshProblem = await loadRepositories(() => ask("/api/repositories/refresh", CHANGE));
  if (refreshProblem) {
    addedStatus.textContent = refreshProblem;
    return;
  }
  try {
    const path = `/api/repositories/added?installation_id=${encodeURIComponent(installationId)}`;
    const body = await untilChecked(
      () => ask(path),
      () => ask(path),
    );
    const names = body.added.map((r) => `${r.owner}/${r.name}`).join(", ");
    // Without an earlier list, the service cannot tell which are new.
    const label = body.known ? "Added" : "Available in Wordwell";
    addedStatus.textContent = [names && `${label}: ${names}.`, body.incomplete && NOT_ALL_CHECKED]
      .filter(Boolean)
      .join(" ");
    addedList.replaceChildren(...body.unusable.map(showUnusable));
    added.hidden = !addedStatus.textContent && body.unusable.length === 0;
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    addedStatus.textContent = error.message;
  }
}

/** Reads and clears what GitHub put in the address when it sent the person back. */
function takeReturn() {
  const params = new URLSearchParams(location.search);
  const installationId = params.get("installation_id");
  const requested = params.get("setup_action") === "request";
  if (installationId || requested || params.has("sign-in")) history.replaceState(null, "", "/");
  if (installationId) sessionStorage.setItem(RETURN_KEY, installationId);
  return { outcome: params.get("sign-in"), requested };
}

async function load() {
  const { outcome, requested } = takeReturn();
  let body;
  try {
    body = await ask("/api/session");
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    if (error.status === 401) show(SIGN_IN_PROBLEMS[outcome] ?? "Sign in to continue.");
    else show(error.message, { canSignIn: false });
    return;
  }
  show(`Signed in as ${body.name}.`, { signedIn: true });

  const installationId = sessionStorage.getItem(RETURN_KEY);
  sessionStorage.removeItem(RETURN_KEY);
  if (installationId) return reportAdded(installationId);
  if (requested) {
    added.hidden = false;
    addedStatus.textContent =
      "GitHub sent your request to the organization's owners. The repository appears here after they add it.";
  }
  await loadRepositories(() => ask("/api/repositories"));
}

add.addEventListener("click", () => {
  addStep.hidden = false;
  add.setAttribute("aria-expanded", "true");
});

refresh.addEventListener("click", () =>
  loadRepositories(() => ask("/api/repositories/refresh", CHANGE)),
);

signOut.addEventListener("click", async () => {
  try {
    await fetch("/auth/sign-out", CHANGE).then(async (response) => {
      if (!response.ok) throw new Problem((await response.json()).message);
    });
    sessionStorage.removeItem(RETURN_KEY);
    show("You are signed out.");
  } catch (error) {
    show(error instanceof Problem ? error.message : NO_CONNECTION, { signedIn: true });
  }
});

load();
