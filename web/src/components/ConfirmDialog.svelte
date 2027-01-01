<script lang="ts">
  import { onMount, type Snippet } from "svelte";

  let {
    title,
    confirm,
    onconfirm,
    onclose,
    children,
  }: {
    title: string;
    /** Says what happens, for example "Discard changes". */
    confirm: string;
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
    <button class="button secondary" type="button" onclick={() => dialog.close()}>Cancel</button>
    <button class="button danger" type="button" onclick={accept}>{confirm}</button>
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
