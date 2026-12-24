import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const ANIMATABLE = new Set(["transform", "opacity", "none"]);

function animatedProperties(css: string): string[] {
  const properties: string[] = [];
  for (const [, value] of css.matchAll(
    /transition(?:-property)?\s*:([^;]*);/g,
  )) {
    let depth = 0;
    let item = "";
    const items: string[] = [];
    for (const char of value) {
      if (char === "(") depth++;
      if (char === ")") depth--;
      if (char === "," && depth === 0) {
        items.push(item);
        item = "";
      } else item += char;
    }
    items.push(item);
    for (const entry of items) properties.push(entry.trim().split(/\s+/)[0]);
  }
  for (const [, body] of css.matchAll(
    /@keyframes[^{]+\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g,
  )) {
    for (const [, property] of body.matchAll(/([a-z-]+)\s*:/g))
      properties.push(property);
  }
  return properties;
}

test("only transform and opacity animate (docs/DESIGN.md, Motion)", () => {
  const sheets = readdirSync("src/ui").filter((file) => file.endsWith(".css"));
  expect(sheets.length).toBeGreaterThan(0);
  for (const sheet of sheets) {
    const css = readFileSync(`src/ui/${sheet}`, "utf8");
    for (const property of animatedProperties(css))
      expect(ANIMATABLE.has(property), `${sheet}: ${property}`).toBe(true);
  }
});

// Layout is not measured in jsdom: this pins the rules that keep a very long, unbroken
// title inside its own tile on the TV, where it once ran onto the next title.
test("a poster caption is clipped to its tile, whatever the title", () => {
  const css = readFileSync("src/ui/app.css", "utf8").replace(/\r\n/g, "\n");
  const rule = /\n\.tile-label \{([^}]*)\}/.exec(css)?.[1] ?? "";
  for (const declaration of [
    "display: block;",
    "box-sizing: border-box;",
    "width: 100%;",
    "max-width: var(--poster-width);",
    "white-space: nowrap;",
    "overflow: hidden;",
    "text-overflow: ellipsis;",
    "contain: paint;",
  ])
    expect(rule, declaration).toContain(declaration);
});

test("applied season controls have no decorative underline", () => {
  const css = readFileSync("src/ui/detail.css", "utf8").replace(/\r\n/g, "\n");
  expect(css).not.toMatch(/\.detail-seasons\s+\.action::(?:before|after)\s*\{/);
  expect(css).not.toMatch(
    /\.detail-seasons\s+\.action\[aria-pressed=["']true["']\]::(?:before|after)\s*\{/,
  );
});

test("focused poster marquee uses transform and respects reduced motion", () => {
  const css = readFileSync("src/ui/app.css", "utf8").replace(/\r\n/g, "\n");
  expect(css).toMatch(/\.tile-label-inner\s*\{[^}]*display:\s*inline;/);
  expect(css).toMatch(
    /\.tile-label\.is-marquee \.tile-label-inner\s*\{[^}]*display:\s*inline-block;[^}]*animation:[^;}]*tile-marquee/,
  );
  expect(css).toContain("@keyframes tile-marquee");
  expect(css).toContain(
    "transform: translateX(calc(-1 * var(--marquee-distance)))",
  );
  expect(css).toMatch(
    /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.tile-label\.is-marquee \.tile-label-inner\s*\{[^}]*animation:\s*none/,
  );
});

test("interface text uses no em dash (docs/DESIGN.md, French interface)", () => {
  const sources = readdirSync("src/ui").filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
  );
  expect(sources.length).toBeGreaterThan(0);
  for (const source of sources)
    expect(readFileSync(`src/ui/${source}`, "utf8"), source).not.toContain(
      "\u2014",
    );
});
