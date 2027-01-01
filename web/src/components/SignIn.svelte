<script lang="ts">
  let { message }: { message: string } = $props();
</script>

<main class="narrow">
  <h1>Wordwell</h1>
  <p role="status">{message}</p>
  <a class="button" href="/auth/sign-in">Sign in with GitHub</a>
</main>
