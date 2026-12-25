import { defineConfig, type Plugin } from "vite";
import packageJson from "./package.json" with { type: "json" };

const WEBOS_VERSION = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

// Emits dist/appinfo.json so package.json stays the single source of the version.
function webosAppinfo(version: string): Plugin {
  return {
    name: "sofaly:webos-appinfo",
    apply: "build",
    generateBundle() {
      if (!WEBOS_VERSION.test(version)) {
        throw new Error(
          `package.json version ${version} is not a webOS version: use three integers of 1-9 digits without leading zeros`,
        );
      }
      const appinfo = {
        id: "com.mohcineyahia.sofaly",
        version,
        type: "web",
        main: "index.html",
        title: "Sofaly",
        icon: "icon.png",
        largeIcon: "largeIcon.png",
        iconColor: "#241E1B",
        requiredACG: [],
        // Without it webOS answers Back with history.back() and, with no history, the quit
        // prompt, before the app can close a layer. The app hands an unused Back back itself.
        disableBackHistoryAPI: true,
      };
      this.emitFile({
        type: "asset",
        fileName: "appinfo.json",
        source: `${JSON.stringify(appinfo, null, 2)}\n`,
      });
    },
  };
}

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
  plugins: [classicEntryTags(), webosAppinfo(packageJson.version)],
  build: {
    target: "chrome132", // Chromium measured on the LG C5 (docs/TV_CAPABILITIES.md).
    cssCodeSplit: false,
    modulePreload: false,
    // The packaged app opens from file://, so its one typeface travels inside the stylesheet.
    assetsInlineLimit: (file) => (file.endsWith(".woff2") ? true : undefined),
    rolldownOptions: {
      output: { format: "iife", codeSplitting: false },
    },
  },
});
