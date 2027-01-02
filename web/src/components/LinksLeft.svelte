<script lang="ts">
  import { onMount } from "svelte";
  import type { LinkLeft } from "../lib/move-links";
  import CopyButton from "./CopyButton.svelte";

  let { links, onclose }: { links: LinkLeft[]; onclose: () => void } = $props();

  /** By document, in the order they were found. */
  const byDocument = $derived(
    [...new Set(links.map((l) => l.document))].map((document) => ({
      document,
      addresses: [...new Set(links.filter((l) => l.document === document).map((l) => l.address))],
    })),
  );
  const asText = () =>
    byDocument.map(({ document, addresses }) => [document, ...addresses.map((a) => `  ${a}`)].join("\n")).join("\n");

  let dialog: HTMLDialogElement;
  onMount(() => dialog.showModal());
</script>

<dialog bind:this={dialog} aria-labelledby="links-left-title" {onclose}>
  <h2 id="links-left-title">Some links were not updated</h2>
  <p>Wordwell could not work out these links, so it left them as they are. Check if they still work.</p>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex: so that the keyboard can scroll it -->
  <div class="list" role="region" aria-label="Links that were not updated" tabindex="0">
    {#each byDocument as { document, addresses } (document)}
      <p>{document}</p>
      <ul>
        {#each addresses as address (address)}<li>{address}</li>{/each}
      </ul>
    {/each}
  </div>
  <CopyButton text={asText} label="Copy the list" />
  <div class="actions">
    <button class="button secondary" type="button" onclick={() => dialog.close()}>Close</button>
  </div>
</dialog>

<style>
  .list {
    max-height: 40dvh;
    margin-bottom: 1rem;
    overflow-y: auto;
    overflow-wrap: anywhere;
  }

  .list p,
  .list ul {
    margin: 0;
  }

  .list ul {
    margin-bottom: 0.75rem;
    padding-left: 1.25rem;
  }
</style>
