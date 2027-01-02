import { readdirSync, readFileSync } from "node:fs";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const LIBRARIES = `${import.meta.dirname}/../node_modules/`;
const LICENSE_FILE = /^(licen[cs]e|notice|third_party_notices)(\.(md|txt))?$/i;

/** The library a file in the build comes from, or null for the app's own. */
function libraryOf(file: string): string | null {
  const [, library = null] = /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file) ?? [];
  // Mermaid's own parts have its license.
  return library?.startsWith("@mermaid-js/") ? "mermaid" : library;
}

/** Copies the license of each library in the build to /licenses/. Fails if one has none. */
function licenses(): Plugin {
  return {
    name: "licenses",
    apply: "build",
    generateBundle(_, bundle) {
      const shipped = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const [file, { renderedLength }] of Object.entries(chunk.modules)) {
          const library = renderedLength > 0 ? libraryOf(file) : null;
          if (library) shipped.add(library);
        }
      }
      for (const library of shipped) {
        const files = readdirSync(LIBRARIES + library).filter((name) => LICENSE_FILE.test(name));
        if (files.length === 0) this.error(`${library} is in the build but has no license file.`);
        for (const file of files) {
          const name = `${library.replace("@", "").replace("/", "-")}-${file.replace(/\.(md|txt)$/, "")}`;
          this.emitFile({
            type: "asset",
            fileName: `licenses/${name}.txt`,
            source: readFileSync(`${LIBRARIES}${library}/${file}`),
          });
        }
      }
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [svelte({ configFile: "../svelte.config.js" }), licenses()],
  // Tests mount the screens, which needs the browser's version of Svelte.
  resolve: process.env.VITEST ? { conditions: ["browser"] } : undefined,
  build: {
    target: "es2022",
    rollupOptions: {
      // Each is a page of its own. The guide and the privacy policy can be read without signing in.
      input: ["index.html", "guide.html", "privacy.html"].map((page) => `${import.meta.dirname}/${page}`),
    },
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
