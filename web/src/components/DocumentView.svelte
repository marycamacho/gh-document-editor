<script lang="ts">
  import { untrack } from "svelte";
  import * as api from "../lib/api";
  import { drawDiagrams } from "../lib/diagrams";
  import { findAnchor, renderDocument } from "../lib/render";

  let {
    repository,
    path,
    anchor,
    handled,
    onmissing,
  }: {
    repository: string;
    path: string;
    anchor: string | null;
    /** Deals with a problem that is about more than this document, and says whether it did. */
    handled: (error: api.Problem) => boolean;
    /** The document is not in the repository any more. */
    onmissing: () => void;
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
    try {
      const markdown = await api.getDocument(repository, path);
      if (turn !== latest) return;
      body.append(renderDocument(markdown, source));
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
