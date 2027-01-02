/** What the address says when GitHub sends the person back after signing in or adding repositories. */

/** Kept while the person signs in, if GitHub sent them back before that. */
const ADDED_KEY = "wordwell-added";

const SIGN_IN_PROBLEMS: Record<string, string> = {
  cancelled: "Sign-in was cancelled. You can try again.",
  failed: "Sign-in did not finish. Please try again.",
  unavailable: "GitHub is not responding. Try again in a minute.",
};

export interface Arrival {
  signInProblem: string | null;
  /** GitHub sent the organization's owners a request instead of adding a repository. */
  requested: boolean;
}

const PLACE_KEY = "wordwell-place";

/** Signing in goes through GitHub and back, which loses the part of the address after "#". */
export function rememberPlace(): void {
  if (location.hash) sessionStorage.setItem(PLACE_KEY, location.hash);
}

/** Where the person was before they had to sign in, once. */
export function takePlace(): string | null {
  const place = sessionStorage.getItem(PLACE_KEY);
  sessionStorage.removeItem(PLACE_KEY);
  return place;
}

/** Reads and clears what GitHub put in the address. */
export function takeArrival(): Arrival {
  const params = new URLSearchParams(location.search);
  const installationId = params.get("installation_id");
  const requested = params.get("setup_action") === "request";
  if (location.search) history.replaceState(null, "", location.pathname + location.hash);
  if (installationId) sessionStorage.setItem(ADDED_KEY, installationId);
  return { signInProblem: SIGN_IN_PROBLEMS[params.get("sign-in") ?? ""] ?? null, requested };
}

/** GitHub's number for the installation the person just changed, once. */
export function takeInstallation(): string | null {
  const installationId = sessionStorage.getItem(ADDED_KEY);
  sessionStorage.removeItem(ADDED_KEY);
  return installationId;
}
