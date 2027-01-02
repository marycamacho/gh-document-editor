<script lang="ts">
  import { onMount } from "svelte";
  import type { AddedAnswer, RepositoriesAnswer, RepositoryView } from "../../../shared/api";
  import * as api from "../lib/api";
  import type { Draft, Drafts } from "../lib/drafts";
  import { rememberRepository } from "../lib/last-repository";
  import { endNotice } from "../lib/notice";
  import { routeTo } from "../lib/route";
  import UnsavedChanges from "./UnsavedChanges.svelte";
  import ConfirmDialog from "./ConfirmDialog.svelte";

  let {
    name,
    notice,
    drafts,
    installationId,
    oncontinue,
    onreported,
    onsignedout,
  }: {
    name: string;
    notice: string;
    drafts: Drafts;
    /** Set when GitHub just sent the person back after they changed this installation. */
    installationId: string | null;
    oncontinue: (draft: Draft) => void;
    onreported: () => void;
    onsignedout: (message: string) => void;
  } = $props();

  const ADD_ON_GITHUB = "https://github.com/apps/wordwell-page/installations/new";
  const UNUSABLE =
    "This repository cannot be used with Wordwell because it has rules that prevent saving to it. Wordwell works with repositories that allow saving directly, or through pull requests that need no approvals and no checks.";
  const NOT_ALL_CHECKED = "Some repositories could not be checked. Tap Refresh to try again.";

  let answer = $state<RepositoriesAnswer | null>(null);
  let loading = $state(false);
  let problem = $state("");
  let report = $state<AddedAnswer | null>(null);
  let reporting = $state(false);
  let adding = $state(false);

  /** Unpublished text on this device, also for repositories that cannot be opened now. */
  // svelte-ignore state_referenced_locally: a starting value
  let unpublished = $state.raw<Draft[]>(drafts.all());
  // svelte-ignore state_referenced_locally: a starting value
  let waiting = $state.raw<Draft[]>(drafts.waiting());
  let confirmingSignOut = $state(false);

  const canOpen = (repository: string) =>
    answer?.repositories.some((r) => fullName(r).toLowerCase() === repository.toLowerCase()) ?? false;

  const fullName = (r: { owner: string; name: string }) => `${r.owner}/${r.name}`;
  const reportText = $derived.by(() => {
    if (!report) return "";
    const names = report.added.map((r: RepositoryView) => fullName(r)).join(", ");
    // Without an earlier list, the service cannot tell which are new.
    const label = report.known ? "Added" : "Available in Wordwell";
    return [names && `${label}: ${names}.`, report.incomplete && NOT_ALL_CHECKED]
      .filter(Boolean)
      .join(" ");
  });

  /** Runs `work`, and shows the message of a problem it meets. */
  async function attempt(work: () => Promise<void>) {
    loading = true;
    problem = "";
    try {
      await work();
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      if (error.code === "signed_out") onsignedout(error.message);
      else problem = error.message;
    } finally {
      loading = false;
    }
  }

  const load = () => attempt(async () => void (answer = await api.getRepositories()));
  const refresh = () => attempt(async () => void (answer = await api.refreshRepositories()));
  const signOut = () =>
    attempt(async () => {
      // While still signed in. Their text is about to be deleted.
      const edits = unpublished.filter((d) => d.base !== null);
      await Promise.all(edits.map((d) => endNotice(d.repository, d.path)));
      await api.signOut();
      for (const { repository, path } of unpublished) drafts.remove(repository, path);
      // Someone else may sign in here next.
      rememberRepository(null);
      onsignedout("You are signed out.");
    });

  /** After GitHub sends the person back: what is new, and what cannot be used. */
  async function reportAdded(id: string) {
    reporting = true;
    onreported();
    await attempt(async () => {
      answer = await api.refreshRepositories();
      report = await api.getAdded(id);
    });
    reporting = false;
  }

  onMount(() => {
    document.title = "Wordwell";
    window.scrollTo(0, 0);
    void (installationId ? reportAdded(installationId) : load());
    // A publish can finish after the person came here.
    return drafts.subscribe(() => {
      unpublished = drafts.all();
      waiting = drafts.waiting();
    });
  });
</script>

<main class="narrow">
  <h1>Wordwell</h1>
  <p>Signed in as {name}.</p>
  <p><a class="guide" href="/guide" target="_blank" rel="noopener">How to use Wordwell</a></p>
  <p><a class="guide" href="/privacy" target="_blank" rel="noopener">Privacy policy</a></p>
  <p>Need help? Write to <a class="guide" href="mailto:support@wordwell.page">support@wordwell.page</a>.</p>

  {#if notice}<p class="notice" role="alert">{notice}</p>{/if}

  <UnsavedChanges {waiting} {drafts} {canOpen} {oncontinue} />

  {#if reporting || reportText || report?.unusable.length}
    <section aria-labelledby="added-heading">
      <h2 id="added-heading">Adding repositories</h2>
      <p role="status">{reporting ? "Checking the repositories you added…" : reportText}</p>
      <ul>
        {#each report?.unusable ?? [] as repository (fullName(repository))}
          <li class="unusable">
            <strong>{fullName(repository)}</strong>
            <p>
              {UNUSABLE}
              <a href={repository.removeUrl} target="_blank" rel="noopener noreferrer"
                >Remove Wordwell from it on GitHub</a
              >
            </p>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section aria-labelledby="repositories-heading">
    <h2 id="repositories-heading">Your repositories</h2>
    <p role="status">
      {#if loading}Loading your repositories…{:else if problem}{problem}{:else if answer?.incomplete}{NOT_ALL_CHECKED}{/if}
    </p>
    {#if answer?.repositories.length}
      <ul>
        {#each answer.repositories as repository (fullName(repository))}
          <li>
            <a class="repository" href={routeTo(fullName(repository))}>
              <span class="repository-name">{fullName(repository)}</span>
              {#if repository.access === "read"}<span class="badge">Read-only</span>{/if}
            </a>
          </li>
        {/each}
      </ul>
    {:else if answer && !answer.incomplete && !loading}
      <p>
        You have no repositories in Wordwell yet. A repository appears here once an owner or admin
        adds it, for everyone who can open it on GitHub.
      </p>
    {/if}

    <div class="actions">
      <button
        class="button"
        type="button"
        aria-expanded={adding}
        aria-controls="add-step"
        onclick={() => (adding = !adding)}>Add a repository</button
      >
      <button class="button secondary" type="button" disabled={loading} onclick={refresh}
        >Refresh</button
      >
    </div>
    <div id="add-step" hidden={!adding}>
      <p>You need to be an owner or admin of the repository to add it.</p>
      <p>
        GitHub opens next. Choose the repository there and confirm. GitHub then brings you back
        here.
      </p>
      <a class="button" href={ADD_ON_GITHUB}>Continue to GitHub</a>
    </div>
  </section>

  <button class="button secondary" type="button" disabled={loading} onclick={() =>
      unpublished.length ? (confirmingSignOut = true) : signOut()}>Sign out</button
  >
  {#if confirmingSignOut}
    <ConfirmDialog
      title="Sign out and delete changes that are not saved?"
      confirm="Sign out and delete"
      onconfirm={signOut}
      onclose={() => (confirmingSignOut = false)}
    >
      <p>
        You have changes that are not saved yet. They are only on this device. Signing out deletes
        them. To keep them, save them first.
      </p>
    </ConfirmDialog>
  {/if}
</main>

<style>
  section {
    margin: 2rem 0;
  }

  ul {
    padding: 0;
    list-style: none;
  }

  li {
    border-bottom: 1px solid var(--border);
  }

  .unusable {
    padding: 0.75rem 0;
  }

  .unusable p {
    margin: 0.25rem 0;
    color: var(--text-muted);
  }

  .repository {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-height: 48px;
    padding: 0.5rem;
    color: inherit;
    text-decoration: none;
  }

  .repository:hover {
    background: var(--bg-subtle);
  }

  .repository-name {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
</style>
