<script lang="ts">
  import { untrack } from "svelte";
  import * as api from "../lib/api";
  import CopyButton from "./CopyButton.svelte";
  import DeleteChanges from "./DeleteChanges.svelte";
  import { drawDiagrams } from "../lib/diagrams";
  import type { Draft, Drafts } from "../lib/drafts";
  import { findAnchor, renderDocument } from "../lib/render";

  let {
    repository,
    path,
    anchor,
    content,
    draft,
    beingEdited,
    drafts,
    canEdit,
    opening,
    handled,
    onedit,
    onmenu,
    onshown,
    onmissing,
    ondeleted,
  }: {
    repository: string;
    path: string;
    anchor: string | null;
    /** The content, when it is already known because it was just published. */
    content: Uint8Array | null;
    /** This person's unpublished text for it, if there is any on this device. */
    draft: Draft | null;
    /** Who else is editing it, in words, or "". */
    beingEdited: string;
    drafts: Drafts;
    canEdit: boolean;
    /** The editor is being opened. */
    opening: boolean;
    onedit: () => void;
    /** Shows what else the person can do with it. */
    onmenu: () => void;
    /** The document was fetched, and this is what the person sees. */
    onshown: (content: Uint8Array) => void;
    /** Deals with a problem that is about more than this document, and says whether it did. */
    handled: (error: api.Problem) => boolean;
    /** The document is not in the repository any more. */
    onmissing: () => void;
    /** The person deleted their changes. `neverPublished`: there is no document left. */
    ondeleted: (neverPublished: boolean) => void;
  } = $props();

  let problem = $state("");
  let loading = $state(true);
  let heading: HTMLElement;
  let body: HTMLElement;
  /** Goes up with each load, so a slow answer never replaces a newer document. */
  let latest = 0;

  function goToAnchor() {
    if (anchor) findAnchor(body, anchor)?.scrollIntoView();
  }

  async function load() {
    const turn = ++latest;
    loading = true;
    problem = "";
    body.replaceChildren();
    window.scrollTo(0, 0);
    // So that a keyboard or screen reader carries on from the document.
    heading.focus({ preventScroll: true });
    const source = { repository, path };
    if (draft?.base === null && !content) {
      // Never published, so there is nothing to read yet.
      loading = false;
      return;
    }
    try {
      const stored = content ?? (await api.getDocument(repository, path));
      if (turn !== latest) return;
      onshown(stored);
      body.append(renderDocument(new TextDecoder().decode(stored), source));
      loading = false;
      goToAnchor();
      await drawDiagrams(body, source);
      // Drawings can be taller than their text and move the heading.
      if (turn === latest && body.querySelector(".diagram")) goToAnchor();
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      if (turn !== latest || handled(error)) return;
      loading = false;
      problem = error.message;
      if (error.code === "document_not_found") onmissing();
    }
  }

  $effect(() => {
    void path;
    // A publish that finishes while the person reads the document.
    void content;
    untrack(() => void load());
    return () => void latest++;
  });

  $effect(() => {
    void anchor;
    untrack(goToAnchor);
  });

  /** Tapping a link to the heading that is already in the address does not change the address. */
  function clicked(event: MouseEvent) {
    const link = (event.target as Element).closest("a");
    if (link?.getAttribute("href") === location.hash) goToAnchor();
  }
</script>

<article aria-labelledby="document-path">
  <p id="document-path" tabindex="-1" bind:this={heading}>{path}</p>
  {#if beingEdited}<p class="notice" role="status">{beingEdited}</p>{/if}
  {#if draft}
    <div class="notice">
      <p>
        You have changes to this document that are not saved yet. They are only on this device.
        {#if canEdit && draft.base !== null}
          Save or delete them before you rename, move or delete the document.
        {/if}
      </p>
      <div class="actions">
        {#if canEdit}
          <button class="button" type="button" disabled={opening} onclick={onedit}
            >{opening ? "Opening…" : "Continue editing"}</button
          >
        {/if}
        <CopyButton text={() => draft.text} label="Copy text" />
        <DeleteChanges {draft} {drafts} {ondeleted} />
      </div>
    </div>
  {:else if canEdit && !loading && !problem}
    <div class="actions">
      <button class="button" type="button" disabled={opening} onclick={onedit}
        >{opening ? "Opening…" : "Edit"}</button
      >
      <button class="button secondary" type="button" disabled={opening} onclick={onmenu}
        >Rename, move or delete</button
      >
    </div>
  {/if}
  {#if loading}
    <p role="status">Loading…</p>
  {:else if problem}
    <p role="alert">{problem}</p>
    <button class="button" type="button" onclick={load}>Try again</button>
  {/if}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions: the links inside are the controls -->
  <div class="document" bind:this={body} onclick={clicked}></div>
</article>

<style>
  #document-path {
    margin: 0 0 1rem;
    padding-bottom: 0.5rem;
    border-bottom: 1px solid var(--border);
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }

  #document-path:focus {
    outline: none;
  }
</style>
