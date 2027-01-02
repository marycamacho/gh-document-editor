<script lang="ts">
  import { onMount } from "svelte";
  import { joinPath } from "../../../src/lib/tree";
  import { fileNameFor, nameProblem } from "../lib/new-document";

  let {
    folders,
    taken,
    renaming,
    moved,
    oncreate,
    oncancel,
  }: {
    /** Every folder, "" for the top level first. */
    folders: string[];
    /** Paths that are already in use. */
    taken: string[];
    /** The path of a document that was not published yet and needs another name, or null. */
    renaming: string | null;
    /** `renaming` was published before, and is no longer there. */
    moved: boolean;
    oncreate: (path: string, title: string) => void;
    oncancel: () => void;
  } = $props();

  let title = $state("");
  // svelte-ignore state_referenced_locally: a starting value
  let folder = $state(renaming?.split("/").slice(0, -1).join("/") ?? "");
  // svelte-ignore state_referenced_locally: a starting value
  let typedName = $state<string | null>(renaming?.split("/").at(-1) ?? null);
  let tried = $state(false);
  let first = $state<HTMLInputElement>();

  const name = $derived(typedName?.trim() ?? fileNameFor(title));
  const problem = $derived(
    renaming === null && !title.trim()
      ? "Give the document a title."
      : nameProblem(name, folder, taken),
  );

  function submit(event: SubmitEvent) {
    event.preventDefault();
    tried = true;
    if (!problem) oncreate(joinPath(folder, name), title.trim());
  }

  onMount(() => first?.focus());
</script>

<form onsubmit={submit} novalidate>
  <h2>
    {renaming === null
      ? "New document"
      : moved
        ? "Save as a new document"
        : "Choose another name"}
  </h2>
  {#if renaming === null}
    <label>Title <input type="text" bind:value={title} bind:this={first} autocomplete="off" /></label>
  {/if}
  <label>
    Folder
    <select bind:value={folder}>
      {#each folders as path (path)}<option value={path}>{path || "(top level)"}</option>{/each}
    </select>
  </label>
  {#if renaming === null}
    <label>
      File name
      <input
        type="text"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        bind:value={() => name, (value) => (typedName = value)}
        aria-describedby="name-problem"
      />
    </label>
  {:else}
    <label>
      File name
      <input
        type="text"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        bind:value={() => name, (value) => (typedName = value)}
        bind:this={first}
        aria-describedby="name-problem"
      />
    </label>
  {/if}
  <p id="name-problem" role="alert">{tried && problem ? problem : ""}</p>
  <div class="actions">
    <button class="button" type="submit">{renaming === null ? "Start writing" : "Use this name"}</button>
    <button class="button secondary" type="button" onclick={oncancel}>Cancel</button>
  </div>
</form>

<style>
  form {
    max-width: 30rem;
  }

  label {
    display: block;
    margin: 1rem 0;
    color: var(--text-muted);
  }
</style>
