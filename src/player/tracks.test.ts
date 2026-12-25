import { expect, test } from "vitest";
import {
  audioIdentity,
  cueAt,
  matchingTrack,
  parseSubtitles,
  preferredAudio,
  trackDiagnostic,
} from "./tracks";

test("carried tracks normalize language aliases without losing region or uniqueness", () => {
  const british = {
    language: "eng_GB",
    kind: "main",
    label: "Original",
    enabled: false,
  };
  const american = { ...british, language: "en-US" };
  const wanted = { ...british, language: "en-GB" };
  expect(matchingTrack([american, british], wanted, audioIdentity)).toBe(
    british,
  );
  expect(matchingTrack([american], wanted, audioIdentity)).toBeUndefined();
  expect(
    matchingTrack(
      [british, { ...british, language: "en-gb" }],
      wanted,
      audioIdentity,
    ),
  ).toBeUndefined();
});

test("the track diagnostic lists every track without labels, titles or addresses", () => {
  const video = {
    textTracks: [
      {
        kind: "metadata",
        language: "fre",
        label: "Private title",
        mode: "disabled",
        cues: null,
      },
      {
        kind: "subtitles",
        language: "https://example.invalid/",
        label: "",
        mode: "hidden",
        cues: { length: 3 },
      },
    ],
    audioTracks: [
      { kind: "main", language: "fr", label: "Private", enabled: true },
      { kind: "provider-kind", language: "", label: "", enabled: false },
      { kind: "main", language: "The-Matrix", label: "", enabled: false },
      { kind: "main", language: "abc-12345678", label: "", enabled: false },
      { kind: "main", language: "pt-BR", label: "", enabled: false },
    ],
    mediaId: "_opaque-media-ref",
  } as unknown as HTMLVideoElement;
  const line = trackDiagnostic(video, {
    status: "listed",
    eligible: [],
    ineligible: 2,
  });
  expect(line).toBe(
    "Diagnostic : texte 2 [metadata/fre/disabled/–, subtitles/?/hidden/3] · audio 5 [main/fr, ?/∅, main/?, main/?, main/pt-br] · fichiers externes listés 0 utilisables, 2 ignorés · mediaId oui",
  );
  for (const secret of [
    "Private",
    "example.invalid",
    "opaque",
    "provider-kind",
    "matrix",
    "12345678",
  ])
    expect(line).not.toContain(secret);
  expect(trackDiagnostic({} as HTMLVideoElement, { status: "unknown" })).toBe(
    "Diagnostic : texte 0 · audio 0 · fichiers externes non listés · mediaId non",
  );
});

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
  expect(preferredAudio([{ ...fr, default: true }, es], "en")).toEqual({
    kind: "select",
    track: { ...fr, default: true },
    fallback: true,
  });
  expect(preferredAudio([{ ...fr, language: "" }], "en")).toMatchObject({
    kind: "select",
    fallback: true,
  });
  // A track of unspecified kind is as eligible as a main one, by default and by order.
  const plain = { ...fr, kind: "" };
  expect(preferredAudio([{ ...plain, default: true }, es], "en")).toEqual({
    kind: "select",
    track: { ...plain, default: true },
    fallback: true,
  });
  expect(
    preferredAudio([plain, { ...es, default: false }], "en"),
  ).toMatchObject({ track: plain });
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
