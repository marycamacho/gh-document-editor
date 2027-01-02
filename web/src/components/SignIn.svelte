<script lang="ts">
  let { message }: { message: string } = $props();
</script>

<main class="narrow">
  <h1>Wordwell</h1>
  <p role="status">{message}</p>
  <a class="button" href="/auth/sign-in">Sign in with GitHub</a>
  <p><a class="guide" href="/guide" target="_blank" rel="noopener">How to use Wordwell</a></p>
  <p><a class="guide" href="/privacy" target="_blank" rel="noopener">Privacy policy</a></p>
  <p>Need help? Write to <a class="guide" href="mailto:support@wordwell.page">support@wordwell.page</a>.</p>
</main>
