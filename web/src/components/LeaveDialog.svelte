<script lang="ts">
  import ConfirmDialog from "./ConfirmDialog.svelte";

  let { onleave, onstay }: { onleave: () => void; onstay: () => void } = $props();
</script>

<!-- For the form for another name, when the browser would not keep the text. -->
<ConfirmDialog title="Leave and lose your text?" confirm="Leave" onconfirm={onleave} onclose={onstay}>
  <p>
    This browser could not keep a copy of your text. If you leave, the text you have not saved is
    lost. To keep it, go back and save it, or copy it somewhere safe.
  </p>
</ConfirmDialog>
