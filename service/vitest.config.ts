import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "../wrangler.jsonc" },
      miniflare: {
        // Fixed values, so a developer's own .dev.vars cannot change a result.
        bindings: {
          APP_ORIGIN: "https://wordwell.test",
          GITHUB_CLIENT_ID: "test-client-id",
          GITHUB_CLIENT_SECRET: "test-client-secret",
          SESSION_KEY: btoa("0123456789abcdef0123456789abcdef"),
        },
      },
    }),
  ],
  test: { include: ["test/**/*.test.ts"], restoreMocks: true },
});
