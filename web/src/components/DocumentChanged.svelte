<script lang="ts">
  import type { ChangeAnswer } from "../../../shared/api";
  import { whoUpdated } from "../lib/people";

  let {
    change,
    busy,
    problem,
    onupdate,
    onlater,
  }: {
    change: ChangeAnswer;
    /** The copy is being updated, or a save is under way. */
    busy: boolean;
    /** Why the last try to update did not work. */
    problem: string;
    onupdate: () => void;
    onlater: () => void;
  } = $props();
</script>

<h2>This document changed while you were away</h2>
<p>{whoUpdated(change)} Your changes are safe.</p>
{#if problem}<p>{problem}</p>{/if}
<div class="actions">
  <button class="button" type="button" disabled={busy} onclick={onupdate}>Update my copy</button>
  <button class="button secondary" type="button" disabled={busy} onclick={onlater}>Not now</button>
</div>
