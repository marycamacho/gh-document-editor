<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import type { EditorView, ProblemCode, TreeAnswer } from "../../../shared/api";
  import { folderOf, nameOf } from "../../../shared/paths";
  import { buildTree, filterPaths, folderPaths } from "../../../src/lib/tree";
  import * as api from "../lib/api";
  import type { Draft, Drafts, Published } from "../lib/drafts";
  import type { createEditor } from "../lib/editor";
  import { rememberRepository } from "../lib/last-repository";
  import { endNotice, orElse } from "../lib/notice";
  import { claim, type Release } from "../lib/one-tab";
  import type { LinkLeft, LinkPlan } from "../lib/move-links";
  import { type Action, type Organized, pathAfter, treeAfter } from "../lib/organize";
  import { beingEdited, whoSince } from "../lib/people";
  import { RepositoryText } from "../lib/repository-text";
  import { REPOSITORY_LIST, routeTo } from "../lib/route";
  import { decodeText, type DocumentText, encodeText, versionOf } from "../lib/text";
  import ConfirmDialog from "./ConfirmDialog.svelte";
  import DocumentEditor from "./DocumentEditor.svelte";
  import DocumentTree from "./DocumentTree.svelte";
  import DocumentView from "./DocumentView.svelte";
  import LeaveDialog from "./LeaveDialog.svelte";
  import LinksLeft from "./LinksLeft.svelte";
  import NewDocument from "./NewDocument.svelte";
  import Organize from "./Organize.svelte";
  import UnsavedChanges from "./UnsavedChanges.svelte";

  let {
    repository,
    path,
    anchor,
    drafts,
    resume,
    oncontinue,
    onsignedout,
    onclosed,
  }: {
    repository: string;
    path: string | null;
    anchor: string | null;
    drafts: Drafts;
    /** The address of a document to open for editing as soon as it is shown. */
    resume: string | null;
    /** Goes to the document of a draft and opens it for editing. Null: that is done. */
    oncontinue: (draft: Draft | null) => void;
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
    id: string;
    path: string;
    base: string | null;
    content: DocumentText;
    unpublished: boolean;
    sent: string[];
    /** When other people were told that this person is editing, or 0. */
    noticeAt: number;
    noticedEarlier: boolean;
    createEditor: typeof createEditor;
    /** Lets another tab edit this document. */
    release: Release;
  }
  const OTHER_TAB =
    "You are already editing this document in another tab of this browser. Continue there, or close it there and try again.";
  /** How often to look who is editing, while the page is on the screen. */
  const LOOK_EVERY_MS = 2 * 60 * 1000;
  const NO_LONGER_WRITABLE = "You can no longer change this repository. You can still read it.";
  const NOT_UTF8 =
    "Wordwell can show this document but not edit it, because its text is not saved as UTF-8.";

  let editing = $state.raw<Editing | null>(null);
  let openDocument = $state<ReturnType<typeof DocumentEditor>>();
  /** The form for a new document, or for another name for one that is not published yet. */
  let naming = $state.raw<{
    renaming: Editing | null;
    /** `renaming` was published before, and is no longer there. */
    moved: boolean;
    unkept: boolean;
    /** Names found to be in use in another tab. */
    inUse: string[];
  } | null>(null);
  let editors = $state.raw<EditorView[]>([]);
  const editedByOthers = $derived(beingEdited(editors));
  /** Others who are editing the document that this person wants to edit. */
  let warning = $state.raw<EditorView[] | null>(null);
  /** Asking before text that is only in the naming form is lost. */
  let leavingName = $state.raw<{ onleave: () => void; onstay: () => void } | null>(null);
  let opening = $state(false);
  /** Why an edit could not start, or that a publish worked. */
  let news = $state("");
  /** `news` for the address the person is being taken to. */
  let newsThere = "";
  /** The document or folder that the person is renaming, moving or deleting, or a new folder. */
  let organizing = $state.raw<{ path: string; isFolder: boolean; start: Action | null } | null>(null);
  // svelte-ignore state_referenced_locally: this screen is made again for another repository
  const repositoryText = new RepositoryText(repository);
  /** Links that the last move could not update. */
  let linksLeft = $state.raw<LinkLeft[]>([]);
  /** The document on the screen, as it was fetched. */
  let shown: { path: string; content: Uint8Array } | null = null;
  /** Goes up to fetch the document on the screen again. */
  let fetched = $state(0);
  /** What was just published. GitHub can take a moment to give it back. */
  let published = $state.raw<{ path: string; content: Uint8Array } | null>(null);

  // svelte-ignore state_referenced_locally: a starting value
  let kept = $state.raw(drafts.all());
  const here = $derived(
    kept.filter((d) => d.repository.toLowerCase() === repository.toLowerCase()),
  );
  const unpublished = $derived(new Set(here.map((d) => d.path)));
  // svelte-ignore state_referenced_locally: a starting value
  let waiting = $state.raw(drafts.waiting());
  /** Without the document on the screen, which says so itself. */
  const waitingElsewhere = $derived(
    waiting.filter((d) => d.path !== path || !here.some((h) => h.path === d.path && h.repository === d.repository)),
  );
  function refreshKept() {
    kept = drafts.all();
    waiting = drafts.waiting();
  }

  /** Whether leaving this screen now would lose text, because the browser does not keep it. */
  function unkept(): boolean {
    return openDocument?.unkept() ?? naming?.unkept ?? false;
  }

  /**
   * Asks before the person leaves changes that are not saved. Returns false when
   * there is nothing to ask.
   */
  export function ask(onleave: () => void, onstay: () => void): boolean {
    if (openDocument) return openDocument.ask(onleave, onstay);
    if (!naming?.unkept) return false;
    leavingName = { onleave, onstay };
    return true;
  }

  function answerLeaving(answer: "onleave" | "onstay") {
    const asked = leavingName;
    leavingName = null;
    asked?.[answer]();
  }

  /** The person went back to this document by themselves. */
  export function stopAsking() {
    openDocument?.stay();
    leavingName = null;
  }

  const canEdit = $derived(tree?.repository.access === "write");
  const busy = $derived(opening || editing !== null || naming !== null);
  /** With the documents that are only on this device. */
  const documents = $derived([
    ...new Set([...(tree?.documents ?? []), ...here.filter((d) => !d.base).map((d) => d.path)]),
  ]);
  /**
   * Names a new document cannot have. Unpublished text can be for a document that
   * is no longer in the repository, and a new document must not replace it.
   */
  const taken = $derived.by(() => {
    const own = naming?.renaming?.path;
    const keptHere = here.map((d) => d.path).filter((d) => d !== own);
    return [...(tree?.documents ?? []), ...keptHere, ...(naming?.inUse ?? [])];
  });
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
    // Text that exists only on this screen comes first.
    if (!current || unkept()) return true;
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

  type Start = Pick<Editing, "base" | "content" | "unpublished" | "sent">;

  /** The person's unpublished text, or else the document. Null if it is not UTF-8. */
  async function textToEdit(wanted: string): Promise<Start | null> {
    const draft = drafts.get(repository, wanted);
    if (draft) {
      const { base, text, lineEnd, mark, sent = [] } = draft;
      return { base, content: { text, lineEnd, mark }, unpublished: true, sent };
    }
    const stored =
      published?.path === wanted ? published.content : await api.getDocument(repository, wanted);
    const content = decodeText(stored);
    return content && { base: await versionOf(stored), content, unpublished: false, sent: [] };
  }

  /** `anyway`: also when someone else is editing it. */
  async function edit(anyway = false) {
    const wanted = path;
    if (!wanted || opening) return;
    /** What to undo if the editor does not open. */
    const held: { release: Release | null; notice: boolean } = { release: null, notice: false };
    const ready = await openEditor(async (create): Promise<Editing | null> => {
      const release = await claim(drafts.nameOf(repository, wanted));
      if (!release) {
        news = OTHER_TAB;
        return null;
      }
      held.release = release;
      const start = await textToEdit(wanted);
      if (!start) {
        news = NOT_UTF8;
        return null;
      }
      // A document that was never published is not in anyone else's tree.
      const answer =
        start.base === null
          ? null
          : await orElse(null, () => api.startEditing(repository, wanted, anyway));
      if (answer?.others.length && !anyway) {
        if (current && path === wanted) warning = answer.others;
        return null;
      }
      const noticedEarlier = answer?.alreadyEditing ?? false;
      held.notice = answer !== null && !noticedEarlier;
      return {
        ...start,
        id: crypto.randomUUID(),
        path: wanted,
        noticeAt: answer ? Date.now() : 0,
        noticedEarlier,
        createEditor: create,
        release,
      };
    });
    if (ready) {
      editing = ready;
      return;
    }
    held.release?.();
    if (held.notice) void endNotice(repository, wanted);
  }

  /** Who else is editing. If that cannot be found out, nobody is shown. */
  let lastLook = 0;
  async function lookWhoIsEditing() {
    const turn = ++lastLook;
    const found = await orElse<EditorView[]>([], () => api.getEditing(repository));
    if (current && turn === lastLook) editors = found;
  }

  let create: typeof createEditor;
  async function startNew() {
    const ready = await openEditor((loaded) => Promise.resolve(loaded));
    if (!ready) return;
    create = ready;
    naming = { renaming: null, moved: false, unkept: false, inUse: [] };
  }

  async function named(newPath: string, title: string) {
    const release = await claim(drafts.nameOf(repository, newPath));
    if (!naming) return release?.();
    if (!release) {
      // The form says that the name is taken.
      naming = { ...naming, inUse: [...naming.inUse, newPath] };
      return;
    }
    const old = naming.renaming;
    const content = old?.content ?? { text: `# ${title}\n\n`, lineEnd: "\n", mark: false };
    editing = {
      id: crypto.randomUUID(),
      path: newPath,
      base: null,
      content,
      unpublished: true,
      sent: [],
      noticeAt: 0,
      noticedEarlier: false,
      createEditor: old?.createEditor ?? create,
      release,
    };
    naming = null;
    if (old) {
      drafts.remove(repository, old.path);
      if (old.base !== null) void endNotice(repository, old.path);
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

  function rename(content: DocumentText, moved: boolean) {
    if (!editing) return;
    naming = { renaming: { ...editing, content }, moved, unkept: unkept(), inUse: [] };
    editing = null;
    // This tree does not show yet that the name is in use, or that the document is gone.
    void loadTree({ quietly: true });
  }

  function cancelNaming() {
    const close = () => (naming = null);
    if (!ask(close, () => undefined)) close();
  }

  /** What is kept on this device changed, or a publish worked. */
  function keptChanged(done?: Published) {
    refreshKept();
    if (done?.repository.toLowerCase() !== repository.toLowerCase()) return;
    if (tree && !tree.documents.includes(done.path)) {
      tree = { ...tree, documents: [...tree.documents, done.path] };
    }
    // The person may have gone to another document.
    if (path !== done.path) return;
    published = { path, content: new TextEncoder().encode(encodeText(done.content)) };
    if (!editing) news = "Saved. Everyone who can open this repository can read it.";
  }

  /** What an action did, for the person. */
  function saying({ from, to, isFolder }: Organized): string {
    if (to === null) return `${from} was deleted.`;
    if (from === null) return `The folder ${to} was created.`;
    const what = isFolder ? "The folder" : "The document";
    return folderOf(from) === folderOf(to)
      ? `${what} is now named ${nameOf(to)}.`
      : `${what} is now in ${folderOf(to) || "the top level"}.`;
  }

  /**
   * Shows the repository after an action, without waiting for GitHub to give it.
   * `version`: of a document that was moved.
   */
  async function organized(
    done: Organized,
    before: TreeAnswer,
    version: string | null,
    links: LinkPlan,
  ) {
    const { from, to, isFolder } = done;
    organizing = null;
    if (!current) return;
    tree = treeAfter(before, done);
    news = saying(done);
    const count = links.changed.length;
    if (count) news += ` Links were updated in ${count} ${count === 1 ? "document" : "documents"}.`;
    linksLeft = links.left;
    if (isFolder && to !== null) {
      if (from !== null) for (const folder of [...openFolders]) openFolders.add(pathAfter(folder, from, to));
      openFoldersAbove(to);
    }

    const at = path;
    if (!at || from === null) return;
    const next = to === null ? null : pathAfter(at, from, to);
    const updated = links.changed.find((c) => c.path === next);
    if (updated && next === at) published = { path: at, content: new TextEncoder().encode(updated.text) };
    if (to === null ? at !== from : next === at) return;
    const seen = updated
      ? new TextEncoder().encode(updated.text)
      : shown?.path === at
        ? shown.content
        : null;
    // GitHub can take a moment to give the document at its new address. Not if
    // it was someone else's newer version that moved.
    const same = seen && (version === null || (await versionOf(seen)) === version);
    if (!current || path !== at) return;
    if (next && same) published = { path: next, content: seen };
    newsThere = news;
    // The old address leads nowhere now, so Back does not go there.
    location.replace(routeTo(repository, next ?? ""));
  }

  /** What is on the screen is not how the repository is now. */
  function lookAgain() {
    published = null;
    fetched++;
    void loadTree({ quietly: true });
  }

  function closed(neverPublished: boolean) {
    editing = null;
    if (neverPublished) location.hash = routeTo(repository);
  }

  // Going somewhere else closes the editor. It keeps the text on this device.
  $effect(() => {
    const at = path;
    untrack(() => {
      if (editing?.path !== at) editing = null;
      if (published?.path !== at) published = null;
      naming = null;
      leavingName = null;
      warning = null;
      organizing = null;
      news = newsThere;
      newsThere = "";
    });
  });

  // One editor for each document in this browser.
  $effect(() => {
    const release = editing?.release;
    return () => release?.();
  });

  const opened = $derived(tree !== null);
  $effect(() => {
    void path;
    if (opened) untrack(() => void lookWhoIsEditing());
  });

  // After "Continue editing" in the message about changes that are not saved.
  $effect(() => {
    if (!tree || !path || resume !== routeTo(repository, path)) return;
    untrack(() => {
      oncontinue(null);
      if (canEdit) void edit();
    });
  });

  onMount(() => {
    void loadTree();
    const unsubscribe = drafts.subscribe(keptChanged);
    const looking = setInterval(() => {
      if (opened && !document.hidden) void lookWhoIsEditing();
    }, LOOK_EVERY_MS);
    return () => {
      current = false;
      clearInterval(looking);
      unsubscribe();
    };
  });

  function openFoldersAbove(item: string) {
    for (let folder = folderOf(item); folder; folder = folderOf(folder)) openFolders.add(folder);
  }
  // Show where the open document is in the tree.
  $effect(() => {
    const at = path ?? "";
    untrack(() => openFoldersAbove(at));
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
<svelte:window
  onstorage={refreshKept}
  onbeforeunload={(event) => {
    if (naming?.unkept) event.preventDefault();
  }}
/>

<svelte:document
  onvisibilitychange={() => {
    if (opened && !document.hidden) void lookWhoIsEditing();
  }}
/>

{#if !editing && !naming && waitingElsewhere.length}
  <div class="unsaved"><UnsavedChanges waiting={waitingElsewhere} {drafts} {oncontinue} /></div>
{/if}

<header>
  <a class="back" href={REPOSITORY_LIST}>Repositories</a>
  <h1>{repository}</h1>
  {#if tree?.repository.access === "read"}<span class="badge">Read-only</span>{/if}
  <!-- In a new tab, so that text being edited stays open. -->
  <a class="guide" href="/guide" target="_blank" rel="noopener">Guide</a>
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
        <div class="new">
          <button class="button" type="button" disabled={busy} onclick={startNew}>New document</button>
          <button
            class="button secondary"
            type="button"
            disabled={busy}
            onclick={() => {
              organizing = { path: folderOf(path ?? ""), isFolder: true, start: "create-folder" };
            }}>New folder</button
          >
        </div>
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
      <DocumentTree {nodes} {repository} {path} {openFolders} {filtering} {unpublished} beingEdited={editedByOthers} {busy}
        onmenu={canEdit ? (folder) => (organizing = { path: folder, isFolder: true, start: null }) : null} />
    </nav>
    <main>
      {#if naming}
        <NewDocument
          {folders}
          {taken}
          renaming={naming.renaming?.path ?? null}
          moved={naming.moved}
          oncreate={named}
          oncancel={cancelNaming}
        />
      {:else if path && editing?.path === path}
        <a class="all-documents" href={routeTo(repository)}>All documents</a>
        <DocumentEditor
          {repository}
          {...editing}
          bind:this={openDocument}
          {drafts}
          onclosed={closed}
          onrename={rename}
          {onsignedout}
        />
      {:else if path}
        {#if news}<p class="notice" role="alert">{news}</p>{/if}
        <a class="all-documents" href={routeTo(repository)}>All documents</a>
        {#key fetched}
          <DocumentView
            {repository}
            {path}
            {anchor}
            content={published?.path === path ? published.content : null}
            draft={here.find((d) => d.path === path) ?? null}
            beingEdited={editedByOthers.get(path) ?? ""}
            {drafts}
            ondeleted={closed}
            {canEdit}
            {opening}
            {handled}
            onedit={() => edit()}
            onmenu={() => (organizing = { path, isFolder: false, start: null })}
            onshown={(content) => (shown = { path, content })}
            onmissing={() => loadTree({ quietly: true })}
          />
        {/key}
      {:else}
        <p class="empty">Pick a document to read it.</p>
      {/if}
    </main>
  </div>
{/if}

{#if warning}
  <ConfirmDialog
    title="Someone else is editing this document"
    confirm="Edit anyway"
    cancel="Go back"
    onconfirm={() => {
      warning = null;
      void edit(true);
    }}
    onclose={() => (warning = null)}
  >
    <p>
      Being edited by {whoSince(warning)}. You can edit it too. If you both change the same place,
      you will be asked what to keep.
    </p>
  </ConfirmDialog>
{/if}

{#if organizing && tree}
  {#key organizing}
    <Organize
      {repository}
      {...organizing}
      {tree}
      {folders}
      unsaved={unpublished}
      version={() => versionOf(shown!.content)}
      read={repositoryText.read}
      {handled}
      onreadonly={() => {
        organizing = null;
        news = NO_LONGER_WRITABLE;
        void loadTree({ quietly: true });
      }}
      onstale={lookAgain}
      ondone={organized}
      onclose={() => (organizing = null)}
    />
  {/key}
{/if}

{#if linksLeft.length}
  <LinksLeft links={linksLeft} onclose={() => (linksLeft = [])} />
{/if}

{#if leavingName}
  <LeaveDialog onleave={() => answerLeaving("onleave")} onstay={() => answerLeaving("onstay")} />
{/if}

<style>
  .unsaved {
    padding: 1rem 1rem 0;
  }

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

  header .guide {
    margin-left: auto;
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

  .new {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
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
