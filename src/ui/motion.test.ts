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
