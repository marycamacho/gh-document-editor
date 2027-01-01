import { readFileSync } from "node:fs";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** The libraries the app ships, and the license files each one needs to ship with. */
const LICENSES = {
  dompurify: ["LICENSE"],
  marked: ["LICENSE.md"],
  mermaid: ["LICENSE", "THIRD_PARTY_NOTICES"],
  svelte: ["LICENSE.md"],
};

/** Copies them to /licenses/. The build fails if one is missing. */
function licenses(): Plugin {
  return {
    name: "licenses",
    apply: "build",
    generateBundle() {
      for (const [library, files] of Object.entries(LICENSES)) {
        for (const file of files) {
          this.emitFile({
            type: "asset",
            fileName: `licenses/${library}-${file.replace(/\.md$/, "")}.txt`,
            source: readFileSync(`${import.meta.dirname}/../node_modules/${library}/${file}`),
          });
        }
      }
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [svelte({ configFile: "../svelte.config.js" }), licenses()],
  build: {
    target: "es2022",
    // The content security policy does not allow files written into the page.
    assetsInlineLimit: 0,
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts"],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
