import { expect, test } from "vitest";
import {
  chromiumVersion,
  collectorUrl,
  launchCollector,
  summarize,
  webosHint,
} from "./report";

const WEBOS_UA =
  "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.270 Safari/537.36 WebAppManager";

test("reads the Chromium version and the webOS hint from a user agent", () => {
  expect(chromiumVersion(WEBOS_UA)).toBe("120.0.6099.270");
  expect(webosHint(WEBOS_UA)).toBe("Web0S");
  expect(chromiumVersion("Mozilla/5.0 (X11) Firefox/140.0")).toBeNull();
});

test.each([
  [
    '{"collector":"http://192.0.2.10:8787/report"}',
    "http://192.0.2.10:8787/report",
  ],
  [{ collector: "https://collector.example/r" }, "https://collector.example/r"],
  ['{"collector":"http://user:secret@192.0.2.10/"}', null],
  ['{"collector":"file:///etc/passwd"}', null],
  ['{"collector":"javascript:alert(1)"}', null],
  ["not json", null],
  ["{}", null],
  [undefined, null],
])("launch parameters %j give collector %j", (params, expected) => {
  expect(launchCollector(params)).toBe(expected);
});

test("rejects overlong collector addresses", () => {
  expect(collectorUrl(`http://192.0.2.10/${"a".repeat(200)}`)).toBeNull();
});

test("summarizes the clips that did not play", () => {
  const clip = (label: string, plays: boolean) => ({
    id: label,
    label,
    file: "x",
    metadata: plays,
    plays,
  });
  expect(summarize({ clips: [clip("A", true), clip("B", false)] })).toEqual({
    passed: 1,
    total: 2,
    failed: ["B"],
  });
});
