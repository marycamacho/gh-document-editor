<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { ChangeAnswer } from "../../../shared/api";
  import * as api from "../lib/api";
  import { drawDiagrams } from "../lib/diagrams";
  import { type Draft, type Drafts, NotSaved, type Published, sentSince } from "../lib/drafts";
  import type { createEditor as CreateEditor, Editor } from "../lib/editor";
  import { type Choice, combine, compareVersions, type Part, placesIn } from "../lib/merge";
  import { Notice, orElse } from "../lib/notice";
  import { otherName } from "../lib/people";
  import {
    messageForOwner,
    refusalFrom,
    type RefusedPublish,
    whoToContact,
  } from "../lib/refusal";
  import { renderDocument } from "../lib/render";
  import { decodeText, type DocumentText, encodeText, versionOf } from "../lib/text";
  import ChooseVersions from "./ChooseVersions.svelte";
  import ConfirmDialog from "./ConfirmDialog.svelte";
  import CopyButton from "./CopyButton.svelte";
  import DocumentChanged from "./DocumentChanged.svelte";

  let {
    id,
    repository,
    path,
    base,
    content,
    unpublished,
    sent,
    noticeAt,
    noticedEarlier,
    createEditor,
    drafts,
    onclosed,
    onrename,
    onsignedout,
  }: {
    /** Names this editor in the text it keeps and in what it publishes. */
    id: string;
    repository: string;
    path: string;
    /** The version the edit started from, or null for a new document. */
    base: string | null;
    content: DocumentText;
    /** `content` already has changes that are not published. */
    unpublished: boolean;
    /** Versions of `content` that were already sent to be published. */
    sent: string[];
    /** When other people were told that this person is editing, or 0. */
    noticeAt: number;
    /** They were already told before this editor opened. */
    noticedEarlier: boolean;
    createEditor: typeof CreateEditor;
    drafts: Drafts;
    /** `neverPublished`: there is no document to go back to. */
    onclosed: (neverPublished: boolean) => void;
    /**
     * The text needs a new document: its name is taken, or, when `moved`, the
     * document it was for is no longer there.
     */
    onrename: (content: DocumentText, moved: boolean) => void;
    onsignedout: (message: string) => void;
  } = $props();

  const KEEP_EVERY_MS = 2000;
  const NOT_KEPT =
    "This browser could not keep a copy of your text. Save it, or copy it somewhere safe, before you leave this page.";
  /** Coming back to the app after this long, the person may have missed a change. */
  const AWAY_MS = 5 * 60 * 1000;
  const SAVED = "Saved. Everyone who can open this repository can read it.";

  // One editor is made for each edit. A publish can finish after the person has
  // left it, when its props no longer say which document it was for.
  // svelte-ignore state_referenced_locally
  const at = { repository, path };
  // svelte-ignore state_referenced_locally
  const store = drafts;
  // svelte-ignore state_referenced_locally
  const editorId = id;
  // svelte-ignore state_referenced_locally
  const notice = new Notice(repository, path, noticeAt, noticedEarlier);
  /** The version the text continues from, and the text it had. */
  // svelte-ignore state_referenced_locally
  let version = $state(base);
  // svelte-ignore state_referenced_locally
  let start = content;
  /** `start` itself is not published. */
  // svelte-ignore state_referenced_locally
  let startUnpublished = unpublished;
  // svelte-ignore state_referenced_locally
  let tried = sent;
  // svelte-ignore state_referenced_locally
  let changed = $state(unpublished);
  let notKept = $state(false);
  let online = $state(navigator.onLine);
  let preview = $state(false);
  let publishing = $state(false);
  /** The publish that is under way, and the text it sends. */
  let running: Promise<boolean> | null = null;
  let sendingText: string | null = null;
  /** Save was pressed again during a publish. */
  let again = false;
  let saved = $state(false);
  /** Asking what to do with the changes before the document closes. */
  let closing = $state.raw<{ onleave: () => void; onstay: () => void } | null>(null);
  let problem = $state<api.Problem | null>(null);
  let refused = $state<(RefusedPublish & { message: string }) | null>(null);
  let covered = $state(0);

  /** A published version this text does not continue from. */
  interface Newer {
    version: string;
    content: DocumentText;
    change: ChangeAnswer;
  }
  let newer = $state.raw<Newer | null>(null);
  /** Showing the message about `newer`. Not after "Not now". */
  let telling = $state(false);
  let updating = $state(false);
  let updateProblem = $state("");
  /** The places where the person has to choose, before their copy is updated. */
  let choosing = $state.raw<{ newer: Newer; parts: Part[] } | null>(null);
  /** What updating the copy did. */
  let updated = $state("");
  /** The document was moved, renamed or deleted. */
  let moved = $state(false);
  let hiddenAt = 0;

  let host: HTMLElement;
  let previewed = $state<HTMLElement>();
  let editor: Editor;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Discarded, so there is nothing more to keep. */
  let finished = false;
  /** The person went somewhere else. */
  let left = false;

  const now = (): DocumentText => ({ ...start, text: editor.text });

  /** Keeps a copy on this device. */
  function keepCopy() {
    clearTimeout(timer);
    timer = undefined;
    if (finished) return;
    const current = now();
    // During a save, putting the old text back is a change to what is being sent.
    const differsFromSent = sendingText !== null && current.text !== sendingText;
    changed = startUnpublished || current.text !== start.text || differsFromSent;
    try {
      if (changed) {
        const draft: Draft = {
          ...current, ...at, base: version, editor: editorId, sent: tried, savedAt: Date.now(),
        };
        store.save(draft);
      } else store.remove(at.repository, at.path, editorId);
      notKept = false;
    } catch (error) {
      if (!(error instanceof NotSaved)) throw error;
      notKept = true;
    }
  }

  /** Whether leaving now would lose text, because the browser does not keep it. */
  export function unkept(): boolean {
    keepCopy();
    return !finished && notKept;
  }

  function typed() {
    changed = true;
    // A new document is not in anyone else's tree.
    if (version !== null) notice.typed();
    timer ??= setTimeout(keepCopy, KEEP_EVERY_MS);
  }

  /**
   * Does not read `changed` or `publishing`: while a component is removed, Svelte
   * gives the value that state had before its latest change.
   */
  function endNoticeIfUnchanged() {
    if (!running && !startUnpublished && editor.text === start.text) notice.leftUnchanged();
  }

  /** When the page may be about to go away. */
  function keepNow() {
    if (timer) keepCopy();
  }

  /** This text, or what it started from, is now what everyone reads. */
  function continueFrom(publishedVersion: string, text: DocumentText) {
    version = publishedVersion;
    start = text;
    startUnpublished = false;
    tried = sentSince(tried, publishedVersion);
    keepCopy();
  }

  /**
   * Text from here was published by an editor the person had left. If this text
   * continues from it, that is now the version it started from.
   */
  function publishedEarlier(done?: Published) {
    if (!done || done.editor === editorId || finished) return;
    if (done.repository !== at.repository || done.path !== at.path) return;
    if (done.version === version || !tried.includes(done.version)) return;
    notice.published();
    continueFrom(done.version, done.content);
    if (changed) notice.typed();
  }

  /** The Save button, and Ctrl+S or Command+S. */
  function saveDocument() {
    if (!online || closing || updating || choosing) return;
    if (publishing) again = true;
    else if (changed) void publish();
  }

  function pressed(event: KeyboardEvent) {
    const isSave = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
    if (!isSave || event.key.toLowerCase() !== "s") return;
    // The browser would offer to save the web page.
    event.preventDefault();
    if (!event.repeat) saveDocument();
  }

  /** Returns whether it worked. */
  async function publish(): Promise<boolean> {
    running = send();
    store.setSending(at.repository, at.path, true);
    try {
      return await running;
    } finally {
      running = null;
      store.setSending(at.repository, at.path, false);
      const next = again && !left && !problem && !refused && !telling && !moved;
      again = false;
      if (next) saveDocument();
    }
  }

  /**
   * The published document, if it is this person's own text from a save whose
   * answer was lost. Null for anyone else's text, which must not be replaced.
   */
  async function ownLostSave(): Promise<{ version: string; content: DocumentText } | null> {
    try {
      const stored = await api.getDocument(at.repository, at.path);
      const found = await versionOf(stored);
      const content = decodeText(stored);
      return content && tried.includes(found) ? { version: found, content } : null;
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      return null;
    }
  }

  async function publishText(stored: string): Promise<void> {
    try {
      await api.publish(at.repository, at.path, stored, version);
    } catch (error) {
      const mayBeOwn =
        error instanceof api.Problem && ["document_changed", "name_taken"].includes(error.code ?? "");
      const own = mayBeOwn ? await ownLostSave() : null;
      if (!own) throw error;
      if (!left) continueFrom(own.version, own.content);
      // The service refuses this one too if someone else has changed it since.
      await api.publish(at.repository, at.path, stored, own.version);
    }
  }

  /** The person can keep typing. What they type meanwhile is not part of it. */
  async function send(): Promise<boolean> {
    keepCopy();
    problem = null;
    refused = null;
    newer = null;
    telling = false;
    moved = false;
    updated = "";
    publishing = true;
    const sending = now();
    const stored = encodeText(sending);
    sendingText = sending.text;
    try {
      const sentVersion = await versionOf(new TextEncoder().encode(stored));
      tried = [...tried.filter((v) => v !== sentVersion), sentVersion];
      if (!left) keepCopy();
      await publishText(stored);
      if (!left) {
        saved = true;
        notice.published();
        continueFrom(sentVersion, sending);
        if (changed) notice.typed();
      }
      store.published({
        ...at, version: sentVersion, content: sending, editor: editorId,
      });
      return true;
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      // The text is kept, and the document is still marked as not saved.
      if (left) return false;
      // The person may have put back the published text meanwhile.
      sendingText = null;
      keepCopy();
      // Back to this document's address first. Signing in returns to it.
      stay();
      const refusal = refusalFrom(error.code, error.refusal);
      // Signing in leaves this page, so only when the text is kept.
      if (error.code === "signed_out" && !notKept) onsignedout(error.message);
      else if (refusal) {
        const message = messageForOwner(repository, path, new Date(), refusal);
        refused = { ...refusal, message };
      } else if (error.code === "document_moved") moved = true;
      else if (error.code !== "document_changed" || !(await findNewer())) problem = error;
      await tick();
      document.getElementById("publish-problem")?.scrollIntoView({ block: "center" });
      return false;
    } finally {
      publishing = false;
      sendingText = null;
    }
  }

  /**
   * Looks for a published version this text does not continue from, and shows the
   * message about it. Returns whether there is one.
   */
  async function findNewer(): Promise<boolean> {
    const from = version;
    try {
      const stored = await api.getDocument(at.repository, at.path);
      const found = await versionOf(stored);
      const content = decodeText(stored);
      // Text that is not UTF-8 cannot be put together with this one.
      if (found === from || !content) return false;
      const change = await orElse<ChangeAnswer>({ name: null, you: false, at: null }, () =>
        api.getLastChange(at.repository, at.path),
      );
      // A save may have finished meanwhile, or the person may have left.
      if (version !== from || left || finished) return false;
      if (tried.includes(found)) {
        // This person's own, from a save whose answer was lost.
        continueFrom(found, content);
        if (!changed) notice.end();
        return false;
      }
      newer = { version: found, content, change };
      updateProblem = "";
      telling = true;
      return true;
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      if (error.code !== "document_not_found" || left) return false;
      moved = true;
      return true;
    }
  }

  /** When the person comes back to changes that are not saved. Saving looks again. */
  async function lookAfterAway() {
    if (!changed || version === null) return;
    if (publishing || updating || choosing || telling || moved) return;
    await findNewer();
  }

  /** The text that the edit started from. "" if GitHub no longer has it. */
  async function startingText(): Promise<string> {
    if (!startUnpublished || version === null) return start.text;
    try {
      return decodeText(await api.getVersion(at.repository, version))?.text ?? "";
    } catch (error) {
      // Without it, the person chooses between the two versions as a whole.
      if (error instanceof api.Problem && error.code === "document_not_found") return "";
      throw error;
    }
  }

  async function updateCopy() {
    if (!newer) return;
    const into = newer;
    updating = true;
    updateProblem = "";
    updated = "";
    try {
      const started = await startingText();
      if (left || finished) return;
      const parts = compareVersions(started, editor.text, into.content.text);
      telling = false;
      if (placesIn(parts).length) {
        preview = false;
        choosing = { newer: into, parts };
      } else {
        const other = otherName(into.change);
        const what = other ? `anything ${other} changed` : "anything in the saved version";
        useUpdated(into, combine(parts, []), `Your changes don't affect ${what}. Both are in your document now.`);
      }
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      updateProblem = error.message;
    } finally {
      updating = false;
    }
  }

  function chosen(choices: Choice[]) {
    if (!choosing) return;
    const { newer: into, parts } = choosing;
    useUpdated(into, combine(parts, choices), "Your choices are in your document now.");
  }

  /** Nothing was changed yet. */
  function stopChoosing() {
    choosing = null;
    telling = true;
  }

  /** The person's text now continues from `into`. It is still not saved. */
  function useUpdated(into: Newer, text: string, what: string) {
    // A new editor, because undoing past this point would take out the other
    // person's changes without the person noticing.
    editor.destroy();
    openText(text);
    newer = null;
    choosing = null;
    problem = null;
    saved = false;
    continueFrom(into.version, into.content);
    // Also a notice from before this editor opened: the changes it was for are gone.
    if (!changed) notice.end();
    updated = `Your copy is up to date. ${changed ? what : "It is the same as the saved version."}`;
    void show("write");
  }

  /**
   * Asks what to do with changes that are not saved, before something closes the
   * document. Returns false when there is nothing to ask.
   */
  export function ask(onleave: () => void, onstay: () => void): boolean {
    keepCopy();
    // A publish finishes without this screen. If it fails, its text is still kept.
    const allSent = publishing && editor.text === sendingText && !notKept;
    if (!changed || allSent) return false;
    closing = { onleave, onstay };
    return true;
  }

  export function stay() {
    const asked = closing;
    closing = null;
    asked?.onstay();
  }

  function leave() {
    const asked = closing;
    closing = null;
    asked?.onleave();
  }

  function dropChanges() {
    finished = true;
    clearTimeout(timer);
    store.remove(at.repository, at.path, editorId);
    notice.end();
    leave();
  }

  /** When saving works, the document closes. Otherwise it stays open and says why. */
  async function saveAndLeave() {
    const asked = closing;
    let worked = true;
    while (running) worked = await running;
    if (worked && changed) worked = await publish();
    // The person may have tapped Cancel meanwhile.
    if (worked && closing === asked) leave();
  }

  /** The text stays on this device. */
  function keepAndClose() {
    keepCopy();
    if (!notKept) onclosed(false);
  }

  function close() {
    const closed = () => onclosed(version === null);
    if (!ask(closed, () => undefined)) closed();
  }

  /** Saving was just tried, or cannot be tried. Without a copy on the device there is no later. */
  const cannotSave = $derived(problem !== null || refused !== null || newer !== null || moved);
  const keepForLater = $derived((cannotSave || !online) && !notKept);

  /** Problems that trying again cannot solve. The person's text has to go somewhere else. */
  const NEEDS_CHANGE = ["document_changed", "name_taken", "path_not_allowed"];

  async function show(what: "write" | "preview") {
    preview = what === "preview";
    await tick();
    if (!preview) return editor.focus();
    const source = { repository, path };
    previewed!.replaceChildren(renderDocument(editor.text, source));
    await drawDiagrams(previewed!, source);
  }

  function openText(text: string) {
    editor = createEditor(host, text, `Text of ${path}`, typed, () => covered);
  }

  onMount(() => {
    window.scrollTo(0, 0);
    openText(start.text);
    editor.focus();
    // Claims text kept by an earlier editor, and keeps a new document from the start.
    if (unpublished) keepCopy();
    void lookAfterAway();
    // Asks the browser not to clear what this site keeps. It can say no.
    void navigator.storage?.persist?.().catch(() => false);
    const unsubscribe = store.subscribe(publishedEarlier);
    return () => {
      left = true;
      unsubscribe();
      keepNow();
      endNoticeIfUnchanged();
      editor.destroy();
    };
  });
</script>

<svelte:window
  onkeydown={pressed}
  ononline={() => (online = true)}
  onoffline={() => (online = false)}
  onpagehide={() => {
    keepNow();
    endNoticeIfUnchanged();
  }}
  onbeforeunload={(event) => {
    keepNow();
    if (changed && !finished) event.preventDefault();
  }}
/>
<svelte:document
  onvisibilitychange={() => {
    if (document.hidden) {
      keepNow();
      hiddenAt = Date.now();
    } else if (Date.now() - hiddenAt >= AWAY_MS) void lookAfterAway();
  }}
/>

<section aria-label={`Editing ${path}`}>
  <p class="path">{path}</p>
  <div class="toolbar" bind:clientHeight={covered}>
    {#if !choosing}
      <div class="views" role="group" aria-label="View">
        <button type="button" aria-pressed={!preview} onclick={() => show("write")}>Write</button>
        <button type="button" aria-pressed={preview} onclick={() => show("preview")}>Preview</button>
      </div>
    {/if}
    {#if !preview && !choosing}
      <button class="button secondary" type="button" onclick={() => editor.toggleFind()}
        >Find and replace</button
      >
    {/if}
    <button
      class="button secondary"
      type="button"
      disabled={publishing}
      onclick={close}>Close</button
    >
    <button
      class="button"
      type="button"
      disabled={publishing || !online || !changed || updating || choosing !== null}
      aria-keyshortcuts="Control+S Meta+S"
      onclick={saveDocument}>{publishing ? "Saving…" : "Save"}</button
    >
  </div>

  {#if notKept}
    <p class="notice" role="alert">{NOT_KEPT}</p>
  {:else}
    <p class="hint" role="status">
      {saved && !changed ? SAVED : "Changes you have not saved are only on this device."}
    </p>
  {/if}
  <p class="hint" role="status">
    {#if !online}You are offline. You can keep typing, and save when you are connected again.{/if}
  </p>

  {#if updated}<p class="notice" role="status">{updated}</p>{/if}

  {#if telling && newer}
    <div id="publish-problem" class="notice" role="alert">
      <DocumentChanged
        change={newer.change}
        busy={updating || publishing}
        problem={updateProblem}
        onupdate={updateCopy}
        onlater={() => (telling = false)}
      />
    </div>
  {:else if moved}
    <div id="publish-problem" class="notice" role="alert">
      <h2>This document is no longer here</h2>
      <p>
        It was moved, renamed or deleted while you were away. Your changes are safe. You can save
        your text as a new document{notKept ? "" : ", or keep it on this device for later"}.
      </p>
      <div class="actions">
        <button class="button" type="button" disabled={publishing} onclick={() => onrename(now(), true)}
          >Save as a new document</button
        >
        {#if !notKept}
          <button class="button secondary" type="button" disabled={publishing} onclick={keepAndClose}
            >Keep for later</button
          >
        {/if}
        <CopyButton text={() => editor.text} label="Copy my text" />
      </div>
    </div>
  {:else if refused}
    <div id="publish-problem" class="notice" role="alert">
      <h2>Your changes could not be saved</h2>
      <p>
        {notKept ? "They are still here." : "They are still here, on this device."} Send the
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
          <button class="button" type="button" onclick={() => onrename(now(), false)}>Choose another name</button>
        {:else if !NEEDS_CHANGE.includes(problem.code)}
          <button class="button" type="button" disabled={!online || !changed} onclick={saveDocument}>Try again</button>
        {/if}
        <CopyButton text={() => editor.text} label="Copy my text" />
      </div>
    </div>
  {/if}

  <!-- The editor stays in the page during Preview, so its undo history is kept. -->
  <div class="editor" hidden={preview || choosing !== null} bind:this={host} style:--covered={`${covered}px`}></div>
  {#if choosing}
    <ChooseVersions
      places={placesIn(choosing.parts)}
      name={otherName(choosing.newer.change)}
      onchosen={chosen}
      onstop={stopChoosing}
    />
  {:else if preview}<div class="document" bind:this={previewed}></div>{/if}
</section>

{#if closing}
  <ConfirmDialog
    title={keepForLater ? "Your changes are not saved" : "Do you want to save your changes?"}
    primary={keepForLater
      ? { label: "Keep for later", busy: false, choose: leave }
      : { label: publishing ? "Saving…" : "Save", busy: publishing, choose: saveAndLeave }}
    confirm={keepForLater ? "Delete changes" : "Don't save"}
    onconfirm={dropChanges}
    onclose={stay}
  >
    <p>
      {#if keepForLater}
        {online
          ? newer
            ? "This document changed, so your copy has to be updated before you can save."
            : "They could not be saved."
          : "You are offline, so they cannot be saved now."} You can keep them on this device and save them later.
      {:else if notKept}
        This browser could not keep a copy of your text. If you don't save, it is lost.
      {:else if version === null}
        This document was never saved. If you don't save, all of its text is lost.
      {:else}
        If you don't save, your changes are lost.
      {/if}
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

  .notice :global(h2) {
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
