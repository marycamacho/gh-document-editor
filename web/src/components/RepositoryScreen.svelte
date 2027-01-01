<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import type { ProblemCode, TreeAnswer } from "../../../shared/api";
  import { buildTree, filterPaths, folderPaths } from "../../../src/lib/tree";
  import * as api from "../lib/api";
  import type { Drafts } from "../lib/drafts";
  import type { createEditor } from "../lib/editor";
  import { rememberRepository } from "../lib/last-repository";
  import { REPOSITORY_LIST, routeTo } from "../lib/route";
  import { decodeText, type DocumentText, versionOf } from "../lib/text";
  import DocumentEditor from "./DocumentEditor.svelte";
  import DocumentTree from "./DocumentTree.svelte";
  import DocumentView from "./DocumentView.svelte";
  import NewDocument from "./NewDocument.svelte";

  let {
    repository,
    path,
    anchor,
    drafts,
    onsignedout,
    onclosed,
  }: {
    repository: string;
    path: string | null;
    anchor: string | null;
    drafts: Drafts;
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

  interface Editing {
    path: string;
    base: string | null;
    content: DocumentText;
    unpublished: boolean;
    createEditor: typeof createEditor;
  }
  const NO_LONGER_WRITABLE = "You can no longer change this repository. You can still read it.";
  const NOT_UTF8 =
    "Wordwell can show this document but not edit it, because its text is not saved as UTF-8.";

  let editing = $state.raw<Editing | null>(null);
  /** The form for a new document, or for another name for one that is not published yet. */
  let naming = $state.raw<{ renaming: Editing | null } | null>(null);
  let opening = $state(false);
  /** Why an edit could not start, or that a publish worked. */
  let news = $state("");
  /** What was just published. GitHub can take a moment to give it back. */
  let published = $state.raw<{ path: string; content: Uint8Array } | null>(null);

  // svelte-ignore state_referenced_locally: a starting value
  let kept = $state.raw(drafts.all());
  const here = $derived(
    kept.filter((d) => d.repository.toLowerCase() === repository.toLowerCase()),
  );
  const unpublished = $derived(new Set(here.map((d) => d.path)));
  const refreshKept = () => (kept = drafts.all());

  const canEdit = $derived(tree?.repository.access === "write");
  /** With the documents that are only on this device. */
  const documents = $derived([
    ...new Set([...(tree?.documents ?? []), ...here.filter((d) => !d.base).map((d) => d.path)]),
  ]);
  const folders = $derived([
    ...new Set([
      ...folderPaths(documents),
      ...(tree?.folders ?? []).flatMap((folder) => folderPaths([`${folder}/x`])),
    ]),
  ].sort((a, b) => a.localeCompare(b)));

  const filtering = $derived(filter.trim() !== "");
  const nodes = $derived(
    buildTree(filterPaths(documents, filter), filterPaths(tree?.folders ?? [], filter)),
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

  /**
   * Checks with GitHub that the person can still publish, then gets what the
   * edit needs. Any problem is shown, and then nothing opens.
   */
  async function openEditor<T>(prepare: (create: typeof createEditor) => Promise<T>) {
    opening = true;
    news = "";
    const from = path;
    try {
      const [allowed, { createEditor: create }] = await Promise.all([
        api.canPublish(repository),
        import("../lib/editor").catch(() => {
          throw new api.Problem(
            "Cannot connect. Check your internet connection and try again.",
            "no_connection",
          );
        }),
      ]);
      if (!allowed) {
        news = NO_LONGER_WRITABLE;
        await loadTree({ quietly: true });
        return;
      }
      const ready = await prepare(create);
      // The person may have gone somewhere else while GitHub was answering.
      return current && path === from ? ready : undefined;
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      if (!handled(error)) news = error.message;
    } finally {
      opening = false;
    }
  }

  async function edit() {
    const wanted = path;
    if (!wanted) return;
    const ready = await openEditor(async (create): Promise<Editing | null> => {
      const draft = drafts.get(repository, wanted);
      if (draft) {
        const { base, text, lineEnd, mark } = draft;
        const content = { text, lineEnd, mark };
        return { path: wanted, base, content, unpublished: true, createEditor: create };
      }
      const stored =
        published?.path === wanted ? published.content : await api.getDocument(repository, wanted);
      const content = decodeText(stored);
      if (!content) {
        news = NOT_UTF8;
        return null;
      }
      const base = await versionOf(stored);
      return { path: wanted, base, content, unpublished: false, createEditor: create };
    });
    if (ready) editing = ready;
  }

  let create: typeof createEditor;
  async function startNew() {
    const ready = await openEditor((loaded) => Promise.resolve(loaded));
    if (!ready) return;
    create = ready;
    naming = { renaming: null };
  }

  function named(newPath: string, title: string) {
    const old = naming?.renaming;
    const content = old?.content ?? { text: `# ${title}\n\n`, lineEnd: "\n", mark: false };
    editing = {
      path: newPath,
      base: null,
      content,
      unpublished: true,
      createEditor: old?.createEditor ?? create,
    };
    naming = null;
    if (old) {
      drafts.remove(repository, old.path);
      // Kept under its new name before anything else can happen.
      const { text, lineEnd, mark } = content;
      const savedAt = Date.now();
      try {
        drafts.save({
          repository, path: newPath, base: null, text, lineEnd, mark, savedAt, editor: "",
        });
      } catch {
        // The editor that opens next says so.
      }
    }
    location.hash = routeTo(repository, newPath);
  }

  function rename(content: DocumentText) {
    if (!editing) return;
    naming = { renaming: { ...editing, content } };
    editing = null;
    // The name is in use, which this tree does not show yet.
    void loadTree({ quietly: true });
  }

  function wasPublished(stored: string) {
    if (!editing || !tree) return;
    const { path: at, base } = editing;
    published = { path: at, content: new TextEncoder().encode(stored) };
    if (base === null) tree = { ...tree, documents: [...tree.documents, at] };
    editing = null;
    news = "Published. Everyone who can open this repository can read it.";
  }

  function closed() {
    const wasNew = editing?.base === null;
    editing = null;
    if (wasNew) location.hash = routeTo(repository);
  }

  // Going somewhere else closes the editor. It keeps the text on this device.
  $effect(() => {
    const at = path;
    untrack(() => {
      if (editing?.path !== at) editing = null;
      if (published?.path !== at) published = null;
      naming = null;
      news = "";
    });
  });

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
    if ((path || naming) && !reading) treePosition = window.scrollY;
  });
  $effect(() => {
    const now = path !== null || naming !== null;
    if (now !== reading) void tick().then(() => window.scrollTo(0, now ? 0 : treePosition));
    reading = now;
  });

  $effect(() => {
    document.title = `${path?.split("/").at(-1) ?? repository} · Wordwell`;
  });
</script>

<!-- Another tab may have kept or published something. -->
<svelte:window onstorage={refreshKept} />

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
  <div class="panes" class:reading={path !== null || naming !== null}>
    <nav aria-label="Documents">
      {#if canEdit}
        <button class="button" type="button" disabled={opening || editing !== null} onclick={startNew}
          >New document</button
        >
      {/if}
      {#if news && !path}<p class="notice" role="alert">{news}</p>{/if}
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
      <DocumentTree {nodes} {repository} {path} {openFolders} {filtering} {unpublished} />
    </nav>
    <main>
      {#if naming}
        <NewDocument
          {folders}
          taken={documents.filter((d) => d !== naming?.renaming?.path || tree?.documents.includes(d))}
          renaming={naming.renaming?.path ?? null}
          oncreate={named}
          oncancel={() => (naming = null)}
        />
      {:else if path && editing?.path === path}
        <a class="all-documents" href={routeTo(repository)}>All documents</a>
        <DocumentEditor
          {repository}
          {...editing}
          {drafts}
          onsaved={refreshKept}
          onpublished={wasPublished}
          onclosed={closed}
          onrename={rename}
          {onsignedout}
        />
      {:else if path}
        {#if news}<p class="notice" role="alert">{news}</p>{/if}
        <a class="all-documents" href={routeTo(repository)}>All documents</a>
        <DocumentView
          {repository}
          {path}
          {anchor}
          content={published?.path === path ? published.content : null}
          draft={here.find((d) => d.path === path) ?? null}
          {canEdit}
          {opening}
          {handled}
          onedit={edit}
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

  nav > .button {
    margin-bottom: 1rem;
  }

  main:not(.narrow) {
    min-width: 0;
    padding: 0 1rem 3rem;
  }

  label {
    display: block;
    color: var(--text-muted);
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
