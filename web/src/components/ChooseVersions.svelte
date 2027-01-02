<script lang="ts">
  import { tick } from "svelte";
  import type { Choice, Place } from "../lib/merge";

  let {
    places,
    name,
    onchosen,
    onstop,
  }: {
    /** The places that both people changed. At least one. */
    places: Place[];
    /** The other person, or null for another version by the same person or someone unknown. */
    name: string | null;
    /** One choice for each place. */
    onchosen: (choices: Choice[]) => void;
    onstop: () => void;
  } = $props();

  let choices = $state.raw<Choice[]>([]);
  /** Null once the person has stopped. */
  let heading: HTMLElement | null;

  const place = $derived(places[choices.length]);
  const count = $derived(places.length === 1 ? "1 place" : `${places.length} places`);

  async function choose(choice: Choice) {
    const all = [...choices, choice];
    if (all.length === places.length) return onchosen(all);
    choices = all;
    await tick();
    goToHeading();
  }

  /** So that a keyboard, screen reader or phone carries on from the next place. */
  function goToHeading() {
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "center" });
  }

  $effect(goToHeading);
</script>

{#snippet version(label: string, lines: string[])}
  <h3>{label}</h3>
  {#if lines.some((line) => line.trim())}
    <pre>{lines.join("\n")}</pre>
  {:else}
    <p class="nothing">{lines.length ? "An empty line." : "Nothing. This part was deleted."}</p>
  {/if}
{/snippet}

<div class="choose">
  <p>
    {name ? `You and ${name} both changed ${count}.` : `You changed ${count} that the saved version also changed.`}
    Choose what to keep{places.length === 1 ? "" : " in each one"}.
  </p>
  <h2 tabindex="-1" bind:this={heading}>Place {choices.length + 1} of {places.length}</h2>
  {#if place}
    {@render version("Yours", place.mine)}
    {@render version(name ? `${name}'s` : "The saved version", place.theirs)}
  {/if}
  <div class="actions">
    <button class="button" type="button" onclick={() => choose("mine")}>Keep mine</button>
    <button class="button" type="button" onclick={() => choose("theirs")}
      >{name ? `Keep ${name}'s` : "Keep the saved version"}</button
    >
    <button class="button" type="button" onclick={() => choose("both")}>Keep both</button>
    <button class="button secondary" type="button" onclick={onstop}>Stop</button>
  </div>
  <p class="nothing">If you stop, your text stays as it was. Nothing is saved until you tap Save.</p>
</div>

<style>
  .choose {
    max-width: 48rem;
  }

  h2 {
    margin: 1rem 0 0;
    font-size: 1.125rem;
  }

  h3 {
    margin: 1rem 0 0.25rem;
    font-size: 1rem;
    overflow-wrap: anywhere;
  }

  pre {
    margin: 0;
    padding: 0.75rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg-subtle);
    font: inherit;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .nothing {
    margin: 0;
    color: var(--text-muted);
  }

  .button {
    max-width: 100%;
    overflow-wrap: anywhere;
  }
</style>
