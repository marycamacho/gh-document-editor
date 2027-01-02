import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const WEB = `${import.meta.dirname}/..`;
const read = (path: string) => readFileSync(`${WEB}/${path}`, "utf8");
const guide = new DOMParser().parseFromString(read("guide.html"), "text/html");
const words = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

describe("the guide", () => {
  it("uses the labels that the app has", () => {
    const folders = ["src/components", "src/lib"];
    const app = folders
      .flatMap((folder) => readdirSync(`${WEB}/${folder}`).map((file) => `${folder}/${file}`))
      .filter((file) => !file.endsWith(".test.ts"))
      .map((file) => words(read(file)))
      .join(" ");
    const labels = [...guide.querySelectorAll("b:not(.other)")].map((b) => words(b.textContent));
    expect(labels.length).toBeGreaterThan(20);
    expect(labels.filter((label) => !app.includes(label))).toEqual([]);
  });

  it("has no git words, except where an owner or admin has to know which rule to change", () => {
    const git = /\b(git|branch|commit|merge|push|pull requests?|stash|conflict|clone|fork)(e?s|e?d|ing)?\b/i;
    const text = (element: Element) => words(element.textContent);
    const sections = [...guide.querySelectorAll("section")];
    expect(sections.filter((s) => s.id !== "add").filter((s) => git.test(text(s))).map((s) => s.id)).toEqual([]);
    expect(text(guide.getElementById("add")!).replaceAll("pull requests", "")).not.toMatch(git);
  });

  it("has a place for every link in it, and loads nothing from elsewhere", () => {
    for (const link of guide.querySelectorAll("a")) {
      const href = link.getAttribute("href")!;
      if (href.startsWith("#")) expect(guide.getElementById(href.slice(1)), href).not.toBeNull();
      else expect(["/", "mailto:support@wordwell.page"]).toContain(href);
    }
    expect(guide.querySelector("script, img, iframe")).toBeNull();
  });
});

describe("the installed app", () => {
  it("is described for the browser, and the security rules let it load", () => {
    const manifest = JSON.parse(read("public/manifest.webmanifest")) as Record<string, unknown>;
    expect(manifest).toMatchObject({ name: "Wordwell", start_url: "/", scope: "/", display: "standalone" });
    expect(read("index.html")).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(read("public/_headers")).toContain("manifest-src 'self'");
  });

  it("has every icon it names, in the size it says", () => {
    const size = (path: string) => {
      const png = readFileSync(`${WEB}/public${path}`);
      return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
    };
    const { icons } = JSON.parse(read("public/manifest.webmanifest")) as {
      icons: { src: string; sizes: string }[];
    };
    expect(icons.length).toBeGreaterThan(0);
    for (const { src, sizes } of icons) expect(size(src), src).toBe(sizes);
    expect(size("/apple-touch-icon.png")).toBe("180x180");
    for (const page of ["index.html", "guide.html", "privacy.html"]) {
      const links = [...read(page).matchAll(/rel="(?:apple-touch-)?icon" href="([^"]+)"/g)];
      expect(links).toHaveLength(3);
      for (const [, href] of links) expect(() => read(`public${href}`), href).not.toThrow();
    }
  });

  it("keeps nothing for offline use, so no documents stay in the browser", () => {
    const files = readdirSync(`${WEB}/src`, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.(ts|svelte)$/.test(file) && !file.endsWith(".test.ts"));
    for (const file of files) expect(read(`src/${file}`), file).not.toMatch(/serviceWorker|\bcaches\b|indexedDB/);
  });
});
