<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import type { ProblemCode, TreeAnswer } from "../../../shared/api";
  import { buildTree, filterPaths } from "../../../src/lib/tree";
  import * as api from "../lib/api";
  import { rememberRepository } from "../lib/last-repository";
  import { REPOSITORY_LIST, routeTo } from "../lib/route";
  import DocumentTree from "./DocumentTree.svelte";
  import DocumentView from "./DocumentView.svelte";

  let {
    repository,
    path,
    anchor,
    onsignedout,
    onclosed,
  }: {
    repository: string;
    path: string | null;
    anchor: string | null;
    onsignedout: (message: string) => void;
    /** The repository cannot be opened. */
    onclosed: (message: string) => void;
  } = $props();

  const CLOSES_REPOSITORY = new Set<ProblemCode | "no_connection">([
    "repository_not_found",
    "repository_not_checked",
    "repository_unusable",
  ]);

  let tree = $state.raw<TreeAnswer | null>(null);
  let problem = $state("");
  let filter = $state("");
  const openFolders = new SvelteSet<string>();

  const filtering = $derived(filter.trim() !== "");
  const nodes = $derived(
    tree ? buildTree(filterPaths(tree.documents, filter), filterPaths(tree.folders, filter)) : [],
  );

  let current = true;

  /** Deals with a problem that is about more than one document. Returns whether it did. */
  function handled(error: api.Problem): boolean {
    if (!current) return true;
    if (error.code === "signed_out") onsignedout(error.message);
    else if (CLOSES_REPOSITORY.has(error.code)) onclosed(error.message);
    else return false;
    return true;
  }

  /** `quietly`: keeps showing the tree there is, until there is a newer one. */
  async function loadTree({ quietly = false } = {}) {
    problem = "";
    try {
      const answer = await api.getTree(repository);
      if (!current) return;
      tree = answer;
      rememberRepository(repository);
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      if (!handled(error) && !quietly) problem = error.message;
    }
  }

  onMount(() => {
    void loadTree();
    return () => (current = false);
  });

  // Show where the open document is in the tree.
  $effect(() => {
    const parts = path?.split("/") ?? [];
    untrack(() => {
      for (let i = 1; i < parts.length; i++) openFolders.add(parts.slice(0, i).join("/"));
    });
  });

  // On a phone the tree and the document share the page's scroll position. Keep
  // the tree's place while a document is open.
  let treePosition = 0;
  let reading = false;
  $effect.pre(() => {
    if (path && !reading) treePosition = window.scrollY;
  });
  $effect(() => {
    const now = path !== null;
    if (now !== reading) void tick().then(() => window.scrollTo(0, now ? 0 : treePosition));
    reading = now;
  });

  $effect(() => {
    document.title = `${path?.split("/").at(-1) ?? repository} · Wordwell`;
  });
</script>

<header>
  <a class="back" href={REPOSITORY_LIST}>Repositories</a>
  <h1>{repository}</h1>
  {#if tree?.repository.access === "read"}<span class="badge">Read-only</span>{/if}
</header>

{#if problem}
  <main class="narrow">
    <p role="alert">{problem}</p>
    <button class="button" type="button" onclick={() => loadTree()}>Try again</button>
  </main>
{:else if !tree}
  <main class="narrow"><p role="status">Loading documents…</p></main>
{:else}
  <div class="panes" class:reading={path !== null}>
    <nav aria-label="Documents">
      <label>
        Find a document
        <input type="search" bind:value={filter} autocomplete="off" spellcheck="false" />
      </label>
      {#if !tree.complete}<p class="notice">This repository is too large to show in full</p>{/if}
      <p class="empty" role="status">
        {#if nodes.length === 0}
          {filtering ? "No documents match." : "This repository has no documents yet."}
        {/if}
      </p>
      <DocumentTree {nodes} {repository} {path} {openFolders} {filtering} />
    </nav>
    <main>
      {#if path}
        <a class="all-documents" href={routeTo(repository)}>All documents</a>
        <DocumentView
          {repository}
          {path}
          {anchor}
          {handled}
          onmissing={() => loadTree({ quietly: true })}
        />
      {:else}
        <p class="empty">Pick a document to read it.</p>
      {/if}
    </main>
  </div>
{/if}

<style>
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 0.75rem;
    min-height: 56px;
    padding: 0 1rem;
    border-bottom: 1px solid var(--border);
  }

  h1 {
    margin: 0;
    font-size: 1rem;
    overflow-wrap: anywhere;
  }

  .back,
  .all-documents {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }

  .back::before,
  .all-documents::before {
    content: "‹" / "";
    margin-right: 0.35rem;
  }

  nav {
    padding: 1rem;
  }

  main:not(.narrow) {
    min-width: 0;
    padding: 0 1rem 3rem;
  }

  label {
    display: block;
    color: var(--text-muted);
  }

  input {
    display: block;
    box-sizing: border-box;
    width: 100%;
    min-height: 44px;
    margin-top: 0.25rem;
    padding: 0 0.75rem;
    border: 1px solid var(--control-border);
    border-radius: 8px;
    background: var(--bg);
    color: var(--text);
    font: inherit;
  }

  .empty {
    color: var(--text-muted);
  }

  .empty:empty {
    margin: 0;
  }

  /* On a phone, the tree and the document are separate screens. */
  @media (width < 48rem) {
    .reading nav,
    .panes:not(.reading) main {
      display: none;
    }
  }

  @media (width >= 48rem) {
    .panes {
      display: grid;
      grid-template-columns: 20rem minmax(0, 1fr);
    }

    nav {
      position: sticky;
      top: 0;
      box-sizing: border-box;
      height: 100dvh;
      overflow-y: auto;
      border-right: 1px solid var(--border);
    }

    main:not(.narrow) {
      padding: 1rem 2rem 3rem;
    }

    .all-documents {
      display: none;
    }
  }
</style>
