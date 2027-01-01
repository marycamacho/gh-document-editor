<script lang="ts">
  import { onMount, tick } from "svelte";
  import * as api from "../lib/api";
  import { drawDiagrams } from "../lib/diagrams";
  import { type Draft, type Drafts, NotSaved } from "../lib/drafts";
  import type { createEditor as CreateEditor, Editor } from "../lib/editor";
  import {
    messageForOwner,
    refusalFrom,
    type RefusedPublish,
    whoToContact,
  } from "../lib/refusal";
  import { renderDocument } from "../lib/render";
  import { type DocumentText, encodeText } from "../lib/text";
  import ConfirmDialog from "./ConfirmDialog.svelte";
  import CopyButton from "./CopyButton.svelte";

  let {
    repository,
    path,
    base,
    content,
    unpublished,
    createEditor,
    drafts,
    onsaved,
    onpublished,
    onclosed,
    onrename,
    onsignedout,
  }: {
    repository: string;
    path: string;
    /** The version the edit started from, or null for a new document. */
    base: string | null;
    content: DocumentText;
    /** `content` already has changes that are not published. */
    unpublished: boolean;
    createEditor: typeof CreateEditor;
    drafts: Drafts;
    /** What is kept on this device has changed. */
    onsaved: () => void;
    onpublished: (stored: string) => void;
    onclosed: () => void;
    /** A new document whose name is taken. */
    onrename: (content: DocumentText) => void;
    onsignedout: (message: string) => void;
  } = $props();

  const SAVE_EVERY_MS = 2000;
  const NOT_KEPT =
    "This browser could not keep a copy of your text. Publish it, or copy it somewhere safe, before you leave this page.";

  // One editor is made for each edit, so these start values never change.
  // svelte-ignore state_referenced_locally
  const start = content;
  // svelte-ignore state_referenced_locally
  let changed = $state(unpublished);
  let notKept = $state(false);
  let online = $state(navigator.onLine);
  let preview = $state(false);
  let publishing = $state(false);
  let confirmingDiscard = $state(false);
  let problem = $state<api.Problem | null>(null);
  let refused = $state<(RefusedPublish & { message: string }) | null>(null);
  let covered = $state(0);

  const id = crypto.randomUUID();
  let host: HTMLElement;
  let previewed = $state<HTMLElement>();
  let editor: Editor;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Published or discarded, so there is nothing more to keep. */
  let finished = false;

  const now = (): DocumentText => ({ ...start, text: editor.text });

  /** Keeps a copy on this device. */
  function save() {
    clearTimeout(timer);
    timer = undefined;
    if (finished) return;
    const current = now();
    changed = unpublished || current.text !== start.text;
    try {
      if (changed) {
        const draft: Draft = { ...current, repository, path, base, editor: id, savedAt: Date.now() };
        drafts.save(draft);
      } else drafts.remove(repository, path, id);
      notKept = false;
    } catch (error) {
      if (!(error instanceof NotSaved)) throw error;
      notKept = true;
    }
    onsaved();
  }

  function typed() {
    changed = true;
    timer ??= setTimeout(save, SAVE_EVERY_MS);
  }

  /** When the page may be about to go away. */
  function saveNow() {
    if (timer) save();
  }

  function finish() {
    finished = true;
    clearTimeout(timer);
    drafts.remove(repository, path, id);
    onsaved();
  }

  async function publish() {
    save();
    problem = null;
    refused = null;
    publishing = true;
    editor.setReadOnly(true);
    const stored = encodeText(now());
    try {
      await api.publish(repository, path, stored, base);
      finish();
      onpublished(stored);
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      const refusal = refusalFrom(error.code, error.refusal);
      // Signing in leaves this page, so only when the text is kept.
      if (error.code === "signed_out" && !notKept) onsignedout(error.message);
      else if (refusal) {
        const message = messageForOwner(repository, path, new Date(), refusal);
        refused = { ...refusal, message };
      } else problem = error;
      await tick();
      document.getElementById("publish-problem")?.scrollIntoView({ block: "center" });
    } finally {
      publishing = false;
      editor.setReadOnly(false);
    }
  }

  function discard() {
    finish();
    onclosed();
  }

  /** Problems that trying again cannot solve. The person's text has to go somewhere else. */
  const NEEDS_CHANGE = ["document_changed", "document_moved", "name_taken", "path_not_allowed"];

  async function show(what: "write" | "preview") {
    preview = what === "preview";
    await tick();
    if (!preview) return editor.focus();
    const source = { repository, path };
    previewed!.replaceChildren(renderDocument(editor.text, source));
    await drawDiagrams(previewed!, source);
  }

  onMount(() => {
    window.scrollTo(0, 0);
    editor = createEditor(host, start.text, `Text of ${path}`, typed, () => covered);
    editor.focus();
    // Claims text kept by an earlier editor, and keeps a new document from the start.
    if (unpublished) save();
    // Asks the browser not to clear what this site keeps. It can say no.
    void navigator.storage?.persist?.().catch(() => false);
    return () => {
      saveNow();
      editor.destroy();
    };
  });
</script>

<svelte:window
  ononline={() => (online = true)}
  onoffline={() => (online = false)}
  onpagehide={saveNow}
  onbeforeunload={(event) => {
    saveNow();
    if (notKept) event.preventDefault();
  }}
/>
<svelte:document
  onvisibilitychange={() => {
    if (document.hidden) saveNow();
  }}
/>

<section aria-label={`Editing ${path}`}>
  <p class="path">{path}</p>
  <div class="toolbar" bind:clientHeight={covered}>
    <div class="views" role="group" aria-label="View">
      <button type="button" aria-pressed={!preview} onclick={() => show("write")}>Write</button>
      <button type="button" aria-pressed={preview} onclick={() => show("preview")}>Preview</button>
    </div>
    {#if !preview}
      <button class="button secondary" type="button" onclick={() => editor.toggleFind()}
        >Find and replace</button
      >
    {/if}
    <button
      class="button secondary"
      type="button"
      disabled={publishing}
      onclick={() => (changed ? (confirmingDiscard = true) : discard())}
      >{changed ? "Discard" : "Close"}</button
    >
    <button
      class="button"
      type="button"
      disabled={publishing || !online || !changed}
      onclick={publish}>{publishing ? "Publishing…" : "Publish"}</button
    >
  </div>

  {#if notKept}
    <p class="notice" role="alert">{NOT_KEPT}</p>
  {:else}
    <p class="hint">Text you have not published is kept only on this device.</p>
  {/if}
  <p class="hint" role="status">
    {#if !online}You are offline. You can keep typing, and publish when you are connected again.{/if}
  </p>

  {#if refused}
    <div id="publish-problem" class="notice" role="alert">
      <h2>Your changes could not be published</h2>
      <p>
        {notKept ? "They are still here." : "They are still here, and saved on this device."} Send the
        message below to an owner or admin of this repository so they can fix it.
        {whoToContact(repository, refused)}
      </p>
      <textarea readonly rows="12" aria-label="Message to send">{refused.message}</textarea>
      <CopyButton text={() => refused?.message ?? ""} label="Copy" />
    </div>
  {:else if problem}
    <div id="publish-problem" class="notice" role="alert">
      <p>{problem.message}</p>
      <div class="actions">
        {#if problem.code === "name_taken"}
          <button class="button" type="button" onclick={() => onrename(now())}>Choose another name</button>
        {:else if !NEEDS_CHANGE.includes(problem.code)}
          <button class="button" type="button" disabled={!online} onclick={publish}>Try again</button>
        {/if}
        <CopyButton text={() => editor.text} label="Copy my text" />
      </div>
    </div>
  {/if}

  <!-- The editor stays in the page during Preview, so its undo history is kept. -->
  <div class="editor" hidden={preview} bind:this={host} style:--covered={`${covered}px`}></div>
  {#if preview}<div class="document" bind:this={previewed}></div>{/if}
</section>

{#if confirmingDiscard}
  <ConfirmDialog
    title="Discard your changes?"
    confirm="Discard changes"
    onconfirm={discard}
    onclose={() => (confirmingDiscard = false)}
  >
    <p>
      {base === null
        ? "This document was never published. Its text will be deleted from this device."
        : "The text you have not published will be deleted from this device."}
    </p>
  </ConfirmDialog>
{/if}

<style>
  .path,
  .hint {
    margin: 0.5rem 0;
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }

  .hint:empty {
    display: none;
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 0.5rem 0;
    background: var(--bg);
  }

  .toolbar .button {
    padding: 0 0.9rem;
  }

  .views {
    display: inline-flex;
  }

  .views button {
    min-height: 44px;
    padding: 0 0.9rem;
    border: 1px solid var(--control-border);
    background: var(--bg);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .views button:first-child {
    border-radius: 8px 0 0 8px;
  }

  .views button:last-child {
    margin-left: -1px;
    border-radius: 0 8px 8px 0;
  }

  .views [aria-pressed="true"] {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }

  .editor {
    border: 1px solid var(--control-border);
    border-radius: 8px;
  }

  .editor:focus-within {
    outline: 2px solid var(--accent);
  }

  h2 {
    margin: 0;
    font-size: 1.125rem;
  }

  textarea {
    box-sizing: border-box;
    width: 100%;
    margin-bottom: 0.5rem;
    padding: 0.75rem;
    border: 1px solid var(--control-border);
    border-radius: 8px;
    font: inherit;
  }
</style>
