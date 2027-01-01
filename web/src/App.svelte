<script lang="ts">
  import { onMount } from "svelte";
  import type { SessionAnswer } from "../../shared/api";
  import RepositoryList from "./components/RepositoryList.svelte";
  import RepositoryScreen from "./components/RepositoryScreen.svelte";
  import SignIn from "./components/SignIn.svelte";
  import * as api from "./lib/api";
  import { rememberPlace, takeArrival, takeInstallation, takePlace } from "./lib/arrival";
  import { type Draft, Drafts } from "./lib/drafts";
  import { lastRepository, rememberRepository } from "./lib/last-repository";
  import { parseRoute, REPOSITORY_LIST, routeTo } from "./lib/route";

  const SIGN_IN = "Sign in to continue.";

  type Screen = "loading" | "signed-out" | "unavailable" | "signed-in";

  let screen = $state<Screen>("loading");
  let message = $state("");
  let person = $state<SessionAnswer | null>(null);
  const drafts = $derived(new Drafts(person?.login ?? ""));
  let route = $state(parseRoute(location.hash));
  /** Shown above the repository list: why a repository could not be opened, or a request that was sent. */
  let notice = $state("");
  let installationId = $state<string | null>(null);
  let repositoryScreen = $state<ReturnType<typeof RepositoryScreen>>();
  /** The address of what is shown. Differs from the browser's only while `leaving`. */
  let address = location.hash;
  /** Asking about changes that are not saved, before the address is followed. */
  let leaving = false;
  /** The address of a document to open for editing when it is shown. */
  let resume = $state<string | null>(null);

  function showAddress() {
    leaving = false;
    address = location.hash;
    route = parseRoute(address);
  }

  function goTo(place: string) {
    history.replaceState(null, "", place);
    showAddress();
  }

  async function start() {
    screen = "loading";
    const arrival = takeArrival();
    try {
      person = await api.getSession();
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      const signedOut = error.code === "signed_out";
      message = signedOut ? (arrival.signInProblem ?? SIGN_IN) : error.message;
      screen = signedOut ? "signed-out" : "unavailable";
      if (signedOut) rememberPlace();
      return;
    }
    installationId = takeInstallation();
    const place = takePlace();
    if (arrival.requested) {
      notice =
        "GitHub sent your request to the organization's owners. The repository appears here after they add it.";
    }
    if (installationId || arrival.requested) goTo(REPOSITORY_LIST);
    else if (!location.hash) {
      const last = lastRepository();
      if (place) goTo(place);
      else if (last) goTo(routeTo(last));
    }
    screen = "signed-in";
  }

  /** After a link, or the browser's Back or Forward button. */
  function moved() {
    const next = parseRoute(location.hash);
    const elsewhere = next.repository !== route.repository || next.path !== route.path;
    leaving = elsewhere && (repositoryScreen?.ask(leave, stay) ?? false);
    if (leaving) return;
    repositoryScreen?.stopAsking();
    leave();
  }

  function continueEditing(draft: Draft | null) {
    resume = draft && routeTo(draft.repository, draft.path);
    if (resume) location.hash = resume;
  }

  function leave() {
    showAddress();
    if (route.repository) notice = "";
  }

  function stay() {
    if (!leaving) return;
    leaving = false;
    history.pushState(null, "", address);
  }

  /** A sign-in that ended while the app was open. */
  function signedOut(why: string) {
    rememberPlace();
    message = why;
    screen = "signed-out";
  }

  /** A repository that cannot be opened any more. */
  function closeRepository(why: string) {
    rememberRepository(null);
    resume = null;
    notice = why;
    goTo(REPOSITORY_LIST);
  }

  onMount(() => {
    // Each screen decides where it scrolls to.
    history.scrollRestoration = "manual";
    void start();
  });
</script>

<svelte:window onhashchange={moved} />

{#if screen === "loading"}
  <main class="narrow"><p role="status">Loading…</p></main>
{:else if screen === "unavailable"}
  <main class="narrow">
    <h1>Wordwell</h1>
    <p role="alert">{message}</p>
    <button class="button" type="button" onclick={start}>Try again</button>
  </main>
{:else if screen === "signed-out"}
  <SignIn {message} />
{:else if route.repository}
  {#key route.repository}
    <RepositoryScreen
      bind:this={repositoryScreen}
      repository={route.repository}
      path={route.path}
      anchor={route.anchor}
      {drafts}
      {resume}
      oncontinue={continueEditing}
      onsignedout={signedOut}
      onclosed={closeRepository}
    />
  {/key}
{:else}
  <RepositoryList
    name={person?.name ?? ""}
    {notice}
    {drafts}
    {installationId}
    oncontinue={continueEditing}
    onreported={() => (installationId = null)}
    onsignedout={signedOut}
  />
{/if}
