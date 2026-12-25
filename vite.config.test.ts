import { build } from "vite";
import { expect, test } from "vitest";
import { version } from "./package.json";

test("production build opens from the file system as classic local files", async () => {
  const result = await build({
    logLevel: "silent",
    build: { write: false },
  });
  if (Array.isArray(result) || !("output" in result)) {
    throw new Error("Expected one in-memory build output");
  }
  const files = new Map(
    result.output.map((file) => [
      file.fileName,
      file.type === "chunk"
        ? file.code
        : typeof file.source === "string"
          ? file.source
          : new TextDecoder().decode(file.source),
    ]),
  );
  const html = files.get("index.html") ?? "";
  const appinfo = JSON.parse(files.get("appinfo.json") ?? "{}");
  expect(appinfo).toMatchObject({
    icon: "icon.png",
    largeIcon: "largeIcon.png",
    iconColor: "#241E1B",
  });
  const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag);

  expect(scripts).toEqual([
    expect.stringMatching(/^<script defer src="\.\/assets\/[^"]+\.js">$/),
  ]);
  expect(html).not.toMatch(/type="module"|crossorigin|modulepreload/);

  const references = [
    ...[...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(([, url]) => url),
    ...[...files]
      .filter(([name]) => name.endsWith(".css"))
      .flatMap(([name, css]) =>
        [...css.matchAll(/url\(\s*["']?([^"')]+)/g)].map(
          ([, url]) => new URL(url, `file:///app/${name}`).href,
        ),
      ),
  ].filter((url) => !url.startsWith("data:"));
  expect(references).toHaveLength(2);
  for (const url of references) {
    const name = url.replace(/^\.\/|^file:\/\/\/app\//, "");
    expect(name, url).not.toMatch(/^[a-z]+:|^\//);
    expect(files.has(name), url).toBe(true);
  }

  const chunks = result.output.filter((file) => file.type === "chunk");
  expect(chunks).toHaveLength(1);
  // Parsing as a function body rejects import, export and import.meta.
  expect(() => new Function(chunks[0].code)).not.toThrow();
  expect(chunks[0].code).toContain(version);
});
