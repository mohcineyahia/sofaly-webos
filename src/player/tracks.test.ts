import { expect, test } from "vitest";
import { cueAt, parseSubtitles, preferredAudio } from "./tracks";

test("the unique designated main default wins regardless of list order", () => {
  const fr = { kind: "main", language: "fra", label: "FR", enabled: true };
  const es = {
    kind: "main",
    language: "spa",
    label: "ES",
    enabled: false,
    default: true,
  };
  const commentary = {
    kind: "commentary",
    language: "eng",
    label: "Commentary",
    enabled: false,
  };
  for (const list of [
    [fr, es, commentary],
    [es, commentary, fr],
  ]) {
    expect(preferredAudio(list, "en")).toEqual({
      kind: "select",
      track: es,
      fallback: true,
    });
  }
  expect(preferredAudio([{ ...fr, default: true }, es], "en").kind).toBe(
    "choose",
  );
  expect(preferredAudio([{ ...fr, language: "" }], "en")).toMatchObject({
    kind: "choose",
    reason: "unknown",
  });
});

test.each([
  [
    "vtt",
    "WEBVTT\n\n80\n01:20.000 --> 01:22.000 align:center\n<v Narrator>Line &amp; text",
  ],
  ["srt", "80\r\n00:01:20,000 --> 00:01:22,000\r\n<i>Line &amp; text</i>"],
] as const)(
  "reads %s cues and applies offset to both interval edges",
  (format, source) => {
    const cues = parseSubtitles(source, format);
    for (const tenths of [-50, -5, -1, 0, 1, 5, 50]) {
      const start = 80 + tenths / 10;
      const end = 82 + tenths / 10;
      expect(cueAt(cues, start - 0.001, tenths)).toBe("");
      expect(cueAt(cues, start, tenths)).toBe("Line & text");
      expect(cueAt(cues, end - 0.001, tenths)).toBe("Line & text");
      expect(cueAt(cues, end, tenths)).toBe("");
    }
  },
);
