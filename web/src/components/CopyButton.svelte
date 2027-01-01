<script lang="ts">
  let { text, label }: { text: () => string; label: string } = $props();

  let result = $state("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text());
      result = "Copied.";
    } catch {
      result = "The browser did not allow copying. Select the text and copy it yourself.";
    }
  }
</script>

<span>
  <button class="button secondary" type="button" onclick={copy}>{label}</button>
  <span role="status">{result}</span>
</span>
