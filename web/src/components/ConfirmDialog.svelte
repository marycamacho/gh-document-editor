<script lang="ts">
  import { onMount, type Snippet } from "svelte";

  let {
    title,
    confirm,
    primary = null,
    cancel = "Cancel",
    onconfirm,
    onclose,
    children,
  }: {
    title: string;
    /** Says what happens, for example "Discard changes". */
    confirm: string;
    /** A safer choice, shown first. The dialog stays open while it is `busy`. */
    primary?: { label: string; busy: boolean; choose: () => void } | null;
    cancel?: string;
    onconfirm: () => void;
    onclose: () => void;
    children: Snippet;
  } = $props();

  let dialog: HTMLDialogElement;
  onMount(() => dialog.showModal());

  function accept() {
    dialog.close();
    onconfirm();
  }
</script>

<dialog bind:this={dialog} aria-labelledby="confirm-title" {onclose}>
  <h2 id="confirm-title">{title}</h2>
  {@render children()}
  <div class="actions">
    {#if primary}
      <button class="button" type="button" disabled={primary.busy} onclick={primary.choose}
        >{primary.label}</button
      >
      <button class="button danger" type="button" disabled={primary.busy} onclick={accept}
        >{confirm}</button
      >
    {/if}
    <button class="button secondary" type="button" onclick={() => dialog.close()}>{cancel}</button>
    {#if !primary}
      <button class="button danger" type="button" onclick={accept}>{confirm}</button>
    {/if}
  </div>
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: min(28rem, calc(100vw - 2rem));
    padding: 1.25rem;
    border: 0;
    border-radius: 12px;
    color: inherit;
  }

  dialog::backdrop {
    background: rgb(15 23 42 / 0.5);
  }

  h2 {
    margin: 0;
    font-size: 1.125rem;
  }
</style>
