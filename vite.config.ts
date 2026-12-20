import { defineConfig, type Plugin } from "vite";

// Pages opened from file:// cannot load module scripts or crossorigin
// stylesheets, so the generated entry tags must be classic ones.
function classicEntryTags(): Plugin {
  return {
    name: "sofaly:classic-entry-tags",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, { bundle }) {
        const generated = new Set(
          Object.keys(bundle ?? {}).map((file) => `./${file}`),
        );
        const rewritten: string[] = [];
        const result = html.replace(
          /<(script|link)\b([^>]*)>/g,
          (tag, name: string, attrs: string) => {
            const url = /\b(?:src|href)="([^"]+)"/.exec(attrs)?.[1];
            if (!url || !generated.has(url)) return tag;
            rewritten.push(name);
            if (name === "script") return `<script defer src="${url}">`;
            if (/\brel="stylesheet"/.test(attrs)) {
              return `<link rel="stylesheet" href="${url}">`;
            }
            throw new Error(`Unexpected generated tag: ${tag}`);
          },
        );
        if (rewritten.sort().join() !== "link,script") {
          throw new Error(
            `Expected one generated script and stylesheet, found: ${rewritten.join() || "none"}`,
          );
        }
        return result;
      },
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [classicEntryTags()],
  build: {
    target: "es2017", // Provisional; to be confirmed in M1 on the C5.
    cssCodeSplit: false,
    modulePreload: false,
    rolldownOptions: {
      output: { format: "iife", codeSplitting: false },
    },
  },
});
