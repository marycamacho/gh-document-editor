<script lang="ts">
  import type { Draft, Drafts } from "../lib/drafts";
  import CopyButton from "./CopyButton.svelte";
  import DeleteChanges from "./DeleteChanges.svelte";

  let {
    waiting,
    drafts,
    canOpen = () => true,
    oncontinue,
  }: {
    /** The changes to show, from local storage. */
    waiting: Draft[];
    drafts: Drafts;
    /** Whether the person can still open that repository. */
    canOpen?: (repository: string) => boolean;
    oncontinue: (draft: Draft) => void;
  } = $props();

  const when = (time: number) =>
    new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
</script>

{#if waiting.length}
  <section class="notice" aria-labelledby="unsaved-heading">
    <h2 id="unsaved-heading">You have changes that are not saved</h2>
    <p>They are only on this device.</p>
    <ul>
      {#each waiting as draft (`${draft.repository}/${draft.path}`)}
        <li>
          <strong>{draft.path}</strong>
          <span>{draft.repository}, last changed {when(draft.savedAt)}</span>
          <div class="actions">
            {#if canOpen(draft.repository)}
              <button class="button" type="button" onclick={() => oncontinue(draft)}
                >Continue editing</button
              >
            {:else}
              <CopyButton text={() => draft.text} label="Copy text" />
            {/if}
            <DeleteChanges {draft} {drafts} />
          </div>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  h2 {
    margin: 0;
    font-size: 1.125rem;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li + li {
    margin-top: 1rem;
  }

  strong,
  span {
    display: block;
    overflow-wrap: anywhere;
  }

  span {
    color: var(--text-muted);
  }
</style>
