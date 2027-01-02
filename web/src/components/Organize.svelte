<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import type { EditorView, LinkChanges, TreeAnswer } from "../../../shared/api";
  import { folderOf, nameOf } from "../../../shared/paths";
  import { isDuplicatePath, joinPath } from "../../../src/lib/tree";
  import * as api from "../lib/api";
  import { documentsLinkingTo, type LinkPlan, planMove } from "../lib/move-links";
  import { nameProblem } from "../lib/new-document";
  import { orElse } from "../lib/notice";
  import {
    type Action,
    ALREADY_DONE,
    contentsOf,
    folderNameProblem,
    isDone,
    isInside,
    type Organized,
  } from "../lib/organize";
  import { whoSince } from "../lib/people";
  import { messageForOwner, refusalFrom, whoToContact } from "../lib/refusal";
  import { type Read, storeNewTexts } from "../lib/repository-text";
  import CopyButton from "./CopyButton.svelte";

  let {
    repository,
    path,
    isFolder,
    start,
    tree,
    folders,
    unsaved,
    version,
    read,
    handled,
    onreadonly,
    onstale,
    ondone,
    onclose,
  }: {
    repository: string;
    /** The document or folder. For a new folder, the folder to suggest for it. */
    path: string;
    isFolder: boolean;
    /** Null: the person chooses first. */
    start: Action | null;
    tree: TreeAnswer;
    /** Every folder, "" for the top level first. */
    folders: string[];
    /** Documents with changes on this device that are not saved. */
    unsaved: ReadonlySet<string>;
    /** The version of the document that the person sees. */
    version: () => Promise<string>;
    /** Reads every document, to find the links in them. */
    read: Read;
    /** Deals with a problem that is about more than this item, and says whether it did. */
    handled: (error: api.Problem) => boolean;
    /** The person can no longer change the repository. */
    onreadonly: () => void;
    /** The repository is not as it is shown. */
    onstale: () => void;
    /**
     * `tree`: the one that the change was made to. `version`: of a moved document.
     * `links`: what happened to links.
     */
    ondone: (done: Organized, tree: TreeAnswer, version: string | null, links: LinkPlan) => void;
    onclose: () => void;
  } = $props();

  const NO_LINKS: LinkPlan = { changed: [], left: [] };
  /** How often to start again because someone else saved something in between. */
  const TRIES = 5;
  const WAIT_MS = 1000;

  const CHOICES: Record<"document" | "folder", [Action, string][]> = {
    document: [
      ["rename-document", "Rename"],
      ["move-document", "Move"],
      ["delete-document", "Delete"],
    ],
    folder: [
      ["create-folder", "New folder inside"],
      ["rename-folder", "Rename"],
      ["delete-folder", "Delete"],
    ],
  };
  /** After these, the person has to look again before they can go on. */
  const STALE = ["document_not_found", "document_changed_not_deleted", "folder_not_found", "folder_not_empty"];
  const MOVES_ALONG = "They keep their text, and can save it as a new document.";

  // The dialog is about one item, and is made again for another.
  // svelte-ignore state_referenced_locally
  const item = { path, name: nameOf(path), folder: folderOf(path) };
  // svelte-ignore state_referenced_locally
  let action = $state(start);
  let step = $state<"choosing" | "checking" | "asking" | "working" | "over">("choosing");
  let problem = $state("");
  let refused = $state<{ message: string; contact: string } | null>(null);
  /** The tree from GitHub when the action started. */
  // svelte-ignore state_referenced_locally
  let seen = $state.raw(tree);
  /** How far reading the documents is, or "". */
  let progress = $state("");
  /** The documents that link to the one to delete. */
  let linking = $state.raw<string[]>([]);
  let others = $state.raw<EditorView[]>([]);
  // svelte-ignore state_referenced_locally
  let name = $state(start === "create-folder" ? "" : item.name);
  // svelte-ignore state_referenced_locally
  let folder = $state(start === "create-folder" ? path : item.folder);
  let tried = $state(false);
  let dialog: HTMLDialogElement;
  let closed = false;

  const contents = $derived(contentsOf(seen, item.path));
  const isEmpty = $derived(
    contents !== null && contents.documents + contents.folders + contents.others === 0,
  );
  const otherFolders = $derived(folders.filter((f) => f !== item.folder));
  /** A document with unsaved changes that the action would take away from its text. */
  const inTheWay = $derived(
    action === "create-folder" ? undefined : [...unsaved].find((d) => d === item.path || isInside(d, item.path)),
  );

  const title = $derived.by(() => {
    switch (action) {
      case "rename-document":
      case "rename-folder":
        return `Rename ${item.name}`;
      case "move-document":
        return `Move ${item.name}`;
      case "delete-document":
      case "delete-folder":
        return `Delete ${item.name}?`;
      case "create-folder":
        return "New folder";
      default:
        return item.name;
    }
  });
  const doIt = $derived(
    action === "create-folder"
      ? "Create folder"
      : action === "move-document"
        ? "Move"
        : action?.startsWith("rename")
          ? "Rename"
          : "Delete",
  );
  const deletes = $derived(action === "delete-document" || action === "delete-folder");
  /** There is nothing to confirm, only something to read. */
  const impossible = $derived(
    step === "over" ||
      refused !== null ||
      inTheWay !== undefined ||
      (action === "delete-folder" && !isEmpty) ||
      (action === "move-document" && !otherFolders.length),
  );

  const wrong = $derived.by(() => {
    const typed = name.trim();
    const taken = [...seen.documents, ...unsaved].filter((d) => d !== item.path);
    const takenByFolder = [...folders, ...taken].filter((f) => f !== item.path);
    switch (action) {
      case "rename-document": {
        if (typed === item.name) return "Type a new name.";
        const ending = item.name.slice(item.name.lastIndexOf("."));
        return nameProblem(typed, item.folder, taken, ending);
      }
      case "move-document":
        return isDuplicatePath(joinPath(folder, item.name), taken)
          ? "A document with this name is already in that folder."
          : null;
      case "rename-folder":
        if (typed === item.name) return "Type a new name.";
        return folderNameProblem(typed, item.folder, takenByFolder);
      case "create-folder":
        return folderNameProblem(typed, folder, [...folders, ...taken]);
      default:
        return null;
    }
  });

  const count = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  const list = new Intl.ListFormat("en");
  const inside = $derived(
    contents
      ? list.format([
          ...count(contents.documents, "document", "documents"),
          ...count(contents.folders, "folder", "folders"),
          ...count(contents.others, "file that Wordwell does not show", "files that Wordwell does not show"),
        ])
      : "",
  );

  const showProgress = (done: number, all: number) => {
    const number = new Intl.NumberFormat("en");
    progress = all ? `Looking for links: ${number.format(done)} of ${number.format(all)} documents read` : "";
  };

  /** Checks with GitHub that the person can still publish, and what the item is like now. */
  async function begin(next: Action) {
    action = next;
    step = "checking";
    problem = "";
    if (next === "create-folder") {
      name = "";
      folder = path;
    }
    try {
      const [allowed, fresh, editors] = await Promise.all([
        api.canPublish(repository),
        isFolder && next !== "create-folder" ? api.getTree(repository) : null,
        orElse<EditorView[]>([], () => api.getEditing(repository)),
      ]);
      if (closed) return;
      if (!allowed) return onreadonly();
      // GitHub can be a moment behind what this person just did.
      if (fresh && contentsOf(fresh, item.path)) seen = fresh;
      others = editors.filter((e) => e.path === item.path || isInside(e.path, item.path));
      if (next === "delete-document" && seen.complete) {
        const reading = await read(showProgress);
        if (closed) return;
        linking = reading ? documentsLinkingTo(reading, item.path, repository) : [];
      }
      if (next === "move-document") folder = otherFolders[0] ?? "";
      step = "asking";
      await tick();
      const field = dialog.querySelector<HTMLElement>("input, select");
      field?.focus();
      if (field instanceof HTMLInputElement) field.select();
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      if (closed) return;
      if (handled(error)) return onclose();
      problem = error.message;
      step = start ? "over" : "choosing";
      if (!start) action = null;
    }
  }

  /** A move with its links, ready to be sent. */
  interface Prepared {
    base: string;
    links: LinkPlan;
    send: LinkChanges;
  }
  async function prepare(from: string, to: string): Promise<Prepared> {
    const reading = seen.complete ? await read(showProgress) : null;
    // A document that was not found is gone, and the service says so.
    const found = reading?.documents.find((d) => d.path === from)?.version;
    const base = found ?? (isFolder ? "" : await version());
    if (!reading) return { base, links: NO_LINKS, send: { seen: null, documents: [] } };
    const links = planMove(reading, { from, to }, repository);
    const documents = await storeNewTexts(repository, links.changed);
    return { base, links, send: { seen: reading.seen, documents } };
  }

  /** The last try, if its answer never arrived. It may have worked. */
  let lost: { what: string; prepared: Prepared | null } | null = null;
  /** The move that is being published, and not one that is still being prepared. */
  let sending: Prepared | null = null;
  const LOSES_ANSWER = ["no_connection", "github_unavailable"];

  /** Moves something and its links together, as the repository is at that moment. */
  async function move<T>(from: string, to: string, publish: (prepared: Prepared) => Promise<T>) {
    // The same again after a lost answer, so that it is not done twice.
    let prepared = lost?.prepared ?? (await prepare(from, to));
    for (let attempt = 1; ; attempt++) {
      sending = prepared;
      try {
        return { answer: await publish(prepared), links: prepared.links };
      } catch (error) {
        const changed = error instanceof api.Problem && error.code === "repository_changed";
        if (!changed || attempt === TRIES) throw error;
        // So it was not done, now or before.
        sending = null;
        lost = null;
      }
      // Right after a change, GitHub can still give the files from before it.
      await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
      prepared = await prepare(from, to);
    }
  }

  /** Does it. Returns what changed. */
  async function perform(chosen: Action): Promise<[Organized, string | null, LinkPlan]> {
    const from = item.path;
    switch (chosen) {
      case "rename-document":
      case "move-document": {
        const to = chosen === "move-document" ? joinPath(folder, item.name) : joinPath(item.folder, name.trim());
        const { answer, links } = await move(from, to, ({ base, send }) =>
          api.moveDocument(repository, from, to, base, send),
        );
        return [{ from, to, isFolder: false }, answer.version, links];
      }
      case "delete-document":
        await api.deleteDocument(repository, from, await version());
        return [{ from, to: null, isFolder: false }, null, NO_LINKS];
      case "create-folder": {
        const to = joinPath(folder, name.trim());
        await api.createFolder(repository, to);
        return [{ from: null, to, isFolder: true }, null, NO_LINKS];
      }
      case "rename-folder": {
        const to = joinPath(item.folder, name.trim());
        const { links } = await move(from, to, ({ send }) =>
          api.renameFolder(repository, from, to, send),
        );
        return [{ from, to, isFolder: true }, null, links];
      }
      case "delete-folder":
        await api.deleteFolder(repository, from);
        return [{ from, to: null, isFolder: true }, null, NO_LINKS];
    }
  }

  /** For an earlier try that worked. */
  function whatWasDone(chosen: Action): Organized {
    const from = chosen === "create-folder" ? null : item.path;
    if (chosen.startsWith("delete")) return { from, to: null, isFolder };
    if (chosen === "move-document") return { from, to: joinPath(folder, item.name), isFolder };
    return { from, to: joinPath(from === null ? folder : item.folder, name.trim()), isFolder };
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!action || step !== "asking" || impossible) return;
    tried = true;
    problem = "";
    if (wrong) return;
    step = "working";
    progress = "";
    const what = JSON.stringify([action, folder, name.trim()]);
    if (lost?.what !== what) lost = null;
    const earlier = lost;
    sending = null;
    try {
      const [done, moved, links] = await perform(action);
      ondone(done, seen, moved, links);
    } catch (error) {
      if (!(error instanceof api.Problem)) throw error;
      if (earlier && error.code === ALREADY_DONE[action]) {
        const done = whatWasDone(action);
        const now = await orElse(null, () => api.getTree(repository));
        if (now && isDone(now, done)) {
          // A document that the service did not recognize has changed since. Its new text is fetched.
          const links = (isFolder && earlier.prepared?.links) || NO_LINKS;
          return ondone(done, seen, isFolder ? null : "", links);
        }
      }
      const moves = action.startsWith("rename") || action === "move-document";
      const mayHaveWorked = LOSES_ANSWER.includes(error.code) && (!moves || sending !== null);
      lost = mayHaveWorked ? { what, prepared: sending } : null;
      step = "asking";
      const refusal = refusalFrom(error.code, error.refusal);
      if (error.refusal && refusal) {
        const about = { action: title.replace(/\?$/, ""), path: item.path };
        refused = {
          message: messageForOwner(repository, about, new Date(), refusal),
          contact: whoToContact(repository, refusal),
        };
        return;
      }
      if (handled(error)) return onclose();
      problem = error.message;
      if (!STALE.includes(error.code)) return;
      step = "over";
      onstale();
    }
  }

  onMount(() => {
    dialog.showModal();
    untrack(() => start && void begin(start));
    return () => (closed = true);
  });
</script>

{#snippet nameField(label: string)}
  <label>
    {label}
    <input
      type="text"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      disabled={step === "working"}
      bind:value={name}
      aria-describedby="organize-problem"
    />
  </label>
{/snippet}
{#snippet folderField(label: string, choices: string[])}
  <label>
    {label}
    <select bind:value={folder} disabled={step === "working"}>
      {#each choices as choice (choice)}<option value={choice}>{choice || "(top level)"}</option>{/each}
    </select>
  </label>
{/snippet}

<dialog
  bind:this={dialog}
  aria-labelledby="organize-title"
  {onclose}
  oncancel={(event) => {
    if (step === "working") event.preventDefault();
  }}
>
  <h2 id="organize-title">{title}</h2>
  {#if step === "choosing"}
    {#if problem}<p role="alert">{problem}</p>{/if}
    <div class="choices">
      {#each CHOICES[isFolder ? "folder" : "document"] as [choice, label] (choice)}
        <button class="button secondary" type="button" onclick={() => begin(choice)}>{label}</button>
      {/each}
    </div>
    <div class="actions">
      <button class="button secondary" type="button" onclick={() => dialog.close()}>Cancel</button>
    </div>
  {:else if step === "checking"}
    <p role="status">{progress || "Checking with GitHub…"}</p>
    <div class="actions">
      <button class="button secondary" type="button" onclick={() => dialog.close()}>Cancel</button>
    </div>
  {:else}
    <form onsubmit={submit} novalidate>
      {#if refused}
        <p role="alert">
          This could not be done, and nothing was changed. Send the message below to an owner or
          admin of this repository so they can fix it. {refused.contact}
        </p>
        <textarea readonly rows="10" aria-label="Message to send">{refused.message}</textarea>
        <CopyButton text={() => refused?.message ?? ""} label="Copy" />
      {:else if step === "over"}
        <p role="alert">{problem}</p>
      {:else if inTheWay}
        <p role="alert">
          You have changes to {inTheWay} that are not saved. Save or delete them first.
        </p>
      {:else if action === "delete-folder" && !isEmpty}
        <p>
          This folder cannot be deleted because it is not empty.
          {#if inside}It holds {inside}.{/if}
          {#if contents?.others}Files that Wordwell does not show can be removed on GitHub.{/if}
        </p>
      {:else if action === "move-document" && !otherFolders.length}
        <p>There is no other folder to move it to. Create one first.</p>
      {:else}
        {#if action === "rename-document"}
          {@render nameField("File name")}
        {:else if action === "move-document"}
          {@render folderField("Move to", otherFolders)}
        {:else if action === "create-folder"}
          {@render folderField("Inside", folders)}
          {@render nameField("Folder name")}
        {:else if action === "rename-folder"}
          {@render nameField("Folder name")}
          {#if contents?.others}
            <p>
              This folder holds {count(
                contents.others,
                "file that Wordwell does not show. It moves",
                "files that Wordwell does not show. They move",
              )[0]} with the folder.
            </p>
            <p class="notice">
              Other things can depend on this folder's name, such as a website or a program, and stop
              working. Check with the person who looks after this repository first.
            </p>
          {/if}
          {#if !seen.complete}
            <p>This repository is too large to show in full, so the folder can hold more files.</p>
          {/if}
        {:else if action === "delete-document"}
          <p>
            {item.path} will be deleted for everyone. The owner of the repository can restore it on GitHub.
          </p>
          {#if linking.length}
            <p>
              {linking.length === 1 ? "This document links" : "These documents link"} to it. The links
              will stop working:
            </p>
            <ul class="documents">
              {#each linking as document (document)}<li>{document}</li>{/each}
            </ul>
          {/if}
        {:else}
          <p>{item.path} is empty. It will be deleted for everyone.</p>
        {/if}
        {#if !seen.complete && action !== "create-folder" && action !== "delete-folder"}
          <p>
            This repository is too large for Wordwell to look for links.
            {#if action === "delete-document"}
              Links to this document will stop working.
            {:else}
              Links to what you move, and links inside it, can stop working.
            {/if}
          </p>
        {/if}
        {#if others.length}
          <div class="notice">
            {#if isFolder}
              <ul>
                {#each [...new Set(others.map((e) => e.path))] as edited (edited)}
                  <li>{edited}: being edited by {whoSince(others.filter((e) => e.path === edited))}</li>
                {/each}
              </ul>
            {:else}
              <p>Being edited by {whoSince(others)}.</p>
            {/if}
            <p>{MOVES_ALONG}</p>
          </div>
        {/if}
        {#if step === "working" && progress}<p role="status">{progress}</p>{/if}
        <p id="organize-problem" role="alert">{problem || (tried && wrong ? wrong : "")}</p>
      {/if}
      <div class="actions">
        {#if impossible}
          <button class="button secondary" type="button" onclick={() => dialog.close()}>Close</button>
        {:else}
          <button
            class="button secondary"
            type="button"
            disabled={step === "working"}
            onclick={() => dialog.close()}>Cancel</button
          >
          <button class="button" class:danger={deletes} type="submit" disabled={step === "working"}
            >{step === "working" ? "Saving…" : doIt}</button
          >
        {/if}
      </div>
    </form>
  {/if}
</dialog>

<style>
  h2,
  p,
  li {
    overflow-wrap: anywhere;
  }

  label {
    display: block;
    margin: 1rem 0;
    color: var(--text-muted);
  }

  .choices {
    display: grid;
    gap: 0.5rem;
    margin: 1rem 0;
  }

  .notice p,
  .notice ul {
    margin: 0;
  }

  .notice ul {
    padding-left: 1.25rem;
  }

  .documents {
    max-height: 30dvh;
    overflow-y: auto;
    padding-left: 1.25rem;
  }

  #organize-problem:empty {
    margin: 0;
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
