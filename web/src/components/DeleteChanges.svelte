<script lang="ts">
  import type { Draft, Drafts } from "../lib/drafts";
  import { endNotice } from "../lib/notice";
  import ConfirmDialog from "./ConfirmDialog.svelte";

  let {
    draft,
    drafts,
    ondeleted = () => undefined,
  }: { draft: Draft; drafts: Drafts; ondeleted?: (neverPublished: boolean) => void } = $props();

  let confirming = $state(false);

  function remove() {
    // Removing it also takes it away from this component.
    const { repository, path, base } = draft;
    drafts.remove(repository, path);
    if (base !== null) void endNotice(repository, path);
    ondeleted(base === null);
  }
</script>

<button class="button secondary" type="button" onclick={() => (confirming = true)}
  >Delete changes</button
>
{#if confirming}
  <ConfirmDialog
    title="Delete your changes?"
    confirm="Delete changes"
    onconfirm={remove}
    onclose={() => (confirming = false)}
  >
    <p>
      Your changes to {draft.path} are only on this device.
      {draft.base === null
        ? "This document was never saved, so all of its text is deleted."
        : "The last saved version stays as it is."}
    </p>
  </ConfirmDialog>
{/if}
