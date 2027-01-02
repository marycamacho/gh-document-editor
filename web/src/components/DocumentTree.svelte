<script lang="ts">
  import type { SvelteSet } from "svelte/reactivity";
  import type { TreeNode } from "../../../src/lib/types";
  import { routeTo } from "../lib/route";

  let {
    nodes,
    repository,
    path,
    openFolders,
    filtering,
    unpublished,
    beingEdited,
    onmenu,
    busy,
  }: {
    nodes: TreeNode[];
    repository: string;
    /** The open document. */
    path: string | null;
    openFolders: SvelteSet<string>;
    /** While filtering, every folder is open so its matches show. */
    filtering: boolean;
    /** Documents with unpublished changes on this device. */
    unpublished: ReadonlySet<string>;
    /** Who else is editing a document, in words, by path. */
    beingEdited: ReadonlyMap<string, string>;
    /** Shows what the person can do with a folder. Null if they can only read. */
    onmenu: ((folder: string) => void) | null;
    /** They are doing something else. */
    busy: boolean;
  } = $props();

  function toggle(folder: string) {
    if (!openFolders.delete(folder)) openFolders.add(folder);
  }
</script>

{#snippet level(children: TreeNode[])}
  <ul>
    {#each children as node (node.path)}
      <li>
        {#if node.type === "file"}
          <a
            class="row"
            href={routeTo(repository, node.path)}
            aria-current={node.path === path ? "page" : undefined}
            ><span>{node.name}</span>
            {#if unpublished.has(node.path)}<span class="badge">Not saved</span>{/if}
            {#if beingEdited.has(node.path)}<span class="being-edited"
                >{beingEdited.get(node.path)}</span
              >{/if}</a
          >
        {:else if filtering}
          <span class="row folder open">{node.name}</span>
          {@render level(node.children)}
        {:else}
          {@const open = openFolders.has(node.path)}
          <div class="line">
            <button
              class="row folder"
              class:open
              type="button"
              aria-expanded={open}
              onclick={() => toggle(node.path)}>{node.name}</button
            >
            {#if onmenu}
              <button
                class="more"
                type="button"
                disabled={busy}
                aria-label={`Change folder ${node.name}`}
                onclick={() => onmenu(node.path)}>⋯</button
              >
            {/if}
          </div>
          {#if open}{@render level(node.children)}{/if}
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

{@render level(nodes)}

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  ul ul {
    padding-left: 1rem;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 0.5rem;
    box-sizing: border-box;
    width: 100%;
    min-height: 44px;
    padding: 0.25rem 0.5rem 0.25rem 1.5rem;
    border: 0;
    border-radius: 6px;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    text-decoration: none;
    overflow-wrap: anywhere;
    /* The browser skips drawing rows that are out of sight, so a long list stays quick. */
    content-visibility: auto;
    contain-intrinsic-height: auto 44px;
  }

  .line {
    display: flex;
    /* As for .row, which is inside it here. */
    content-visibility: auto;
    contain-intrinsic-height: auto 44px;
  }

  .line .row {
    flex: 1;
    min-width: 0;
  }

  .more {
    flex-shrink: 0;
    width: 44px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--text-muted);
    font: inherit;
    cursor: pointer;
  }

  .more:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .being-edited {
    width: 100%;
    color: var(--text-muted);
    font-size: 0.875rem;
    font-weight: 400;
  }

  a.row:hover,
  button.row:hover,
  .more:hover:enabled {
    background: var(--bg-subtle);
  }

  button.row {
    cursor: pointer;
  }

  .folder {
    padding-left: 0.5rem;
    font-weight: 600;
  }

  .folder::before {
    content: "▸" / "";
    width: 0.5rem;
    flex-shrink: 0;
  }

  .folder.open::before {
    content: "▾" / "";
  }

  .row[aria-current] {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }
</style>
