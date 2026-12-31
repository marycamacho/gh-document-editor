// Placeholder page for the service base. The web app replaces it.

const status = document.getElementById("status");
const signIn = document.getElementById("sign-in");
const signOut = document.getElementById("sign-out");

const SIGN_IN_PROBLEMS = {
  cancelled: "Sign-in was cancelled. You can try again.",
  failed: "Sign-in did not finish. Please try again.",
  unavailable: "GitHub is not responding. Try again in a minute.",
};
const NO_CONNECTION = "Cannot connect. Check your internet connection and try again.";

function show(message, { signedIn = false, canSignIn = !signedIn } = {}) {
  status.textContent = message;
  signIn.hidden = !canSignIn;
  signOut.hidden = !signedIn;
}

async function load() {
  const outcome = new URLSearchParams(location.search).get("sign-in");
  if (outcome) history.replaceState(null, "", "/");
  try {
    const response = await fetch("/api/session");
    const body = await response.json();
    if (response.ok) show(`Signed in as ${body.name}.`, { signedIn: true });
    else if (response.status === 401) show(SIGN_IN_PROBLEMS[outcome] ?? "Sign in to continue.");
    else show(body.message, { canSignIn: false });
  } catch {
    show(NO_CONNECTION, { canSignIn: false });
  }
}

signOut.addEventListener("click", async () => {
  try {
    const response = await fetch("/auth/sign-out", {
      method: "POST",
      headers: { "X-Wordwell": "1" },
    });
    if (response.ok) show("You are signed out.");
    else show((await response.json()).message, { signedIn: true });
  } catch {
    show(NO_CONNECTION, { signedIn: true });
  }
});

load();
