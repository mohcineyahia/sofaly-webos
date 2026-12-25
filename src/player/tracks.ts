import type { TextSource, TextSources } from "../api/catalog";
import type { NativeTextTrack } from "./native-text";

export const TRACK_TIMEOUT_MS = 5000;

const ALIASES = new Map([
  ["fra", "fr"],
  ["fre", "fr"],
  ["eng", "en"],
  ["spa", "es"],
  ["deu", "de"],
  ["ger", "de"],
  ["ita", "it"],
  ["por", "pt"],
  ["ara", "ar"],
]);

export function languageOf(tag: string) {
  const base = tag.trim().toLowerCase().split(/[-_]/, 1)[0];
  return /^[a-z]{2,3}$/.test(base) && base !== "und"
    ? (ALIASES.get(base) ?? base)
    : null;
}

export interface AudioTrack {
  readonly language: string;
  readonly label: string;
  readonly kind: string;
  readonly default?: boolean;
  enabled: boolean;
}

type VideoWithAudio = HTMLVideoElement & {
  readonly audioTracks?: ArrayLike<AudioTrack> & Partial<EventTarget>;
};

export function audioInventory(video: VideoWithAudio) {
  return video.audioTracks;
}

export function audioTracks(video: VideoWithAudio) {
  return Array.from(audioInventory(video) ?? []);
}

export function isMainAudio(track: AudioTrack) {
  return ["", "main", "alternative"].includes(track.kind);
}

export function preferredAudio(tracks: AudioTrack[], preference: string) {
  const choices = tracks.filter(isMainAudio);
  const matches = choices.filter(
    (track) => languageOf(track.language) === preference,
  );
  if (matches.length === 1)
    return { kind: "select", track: matches[0], fallback: false } as const;
  if (matches.length > 1)
    return { kind: "choose", choices: matches, reason: "multiple" } as const;
  if (!choices.length) return { kind: "unknown" } as const;
  if (choices.some((track) => !languageOf(track.language)))
    return { kind: "choose", choices, reason: "unknown" } as const;
  const main = choices.filter(
    (track) => track.kind === "main" || track.kind === "alternative",
  );
  const defaults = main.filter((track) => track.default === true);
  if (
    main.length === choices.length &&
    (defaults.length === 1 || main.length === 1)
  )
    return {
      kind: "select",
      track: defaults[0] ?? main[0],
      fallback: true,
    } as const;
  return { kind: "choose", choices, reason: "absent" } as const;
}

export function audioConfirmed(video: HTMLVideoElement, target: AudioTrack) {
  const active = audioTracks(video).filter((track) => track.enabled);
  return active.length === 1 && active[0] === target;
}

export function requestAudio(video: HTMLVideoElement, target: AudioTrack) {
  const tracks = audioTracks(video);
  if (!tracks.includes(target)) return false;
  target.enabled = true;
  for (const track of tracks) {
    if (track !== target && track.enabled) track.enabled = false;
  }
  return true;
}

export type SubtitleChoice =
  | { kind: "embedded"; track: TextTrack }
  | { kind: "native"; track: NativeTextTrack }
  /** The same embedded track as "native", read and drawn by Sofaly instead of the TV. */
  | { kind: "mkv"; track: NativeTextTrack }
  | { kind: "external"; source: TextSource };

export type TrackIdentity = Pick<AudioTrack, "language" | "kind" | "label">;

export interface TrackIntent {
  audio?: TrackIdentity;
  /** Null is a confirmed Off, distinct from an unknown choice. */
  subtitles?: TrackIdentity | null;
}

export function audioIdentity({
  language,
  kind,
  label,
}: AudioTrack): TrackIdentity {
  return { language, kind, label };
}

export function subtitleIdentity(choice: SubtitleChoice): TrackIdentity {
  if (choice.kind === "external")
    return {
      language: choice.source.language,
      kind: `external:${choice.source.format}`,
      label: "",
    };
  const { track } = choice;
  return "kind" in track
    ? {
        language: track.language,
        kind: `web:${track.kind}`,
        label: track.label,
      }
    : {
        language: track.language,
        kind: `native:${track.format ?? ""}`,
        label: "",
      };
}

function matchLanguage(tag: string) {
  const [base, ...subtags] = tag.trim().toLowerCase().split(/[-_]/);
  return [languageOf(base) ?? base, ...subtags].join("-");
}

export function matchingTrack<T>(
  choices: T[],
  wanted: TrackIdentity,
  identify: (choice: T) => TrackIdentity,
): T | undefined {
  if (!wanted.language && !wanted.label) return;
  const languageKey = matchLanguage(wanted.language);
  const matches = choices.filter((choice) => {
    const { language, kind, label } = identify(choice);
    return (
      matchLanguage(language) === languageKey &&
      kind === wanted.kind &&
      label === wanted.label
    );
  });
  if (matches.length === 1) return matches[0];
}

export interface Cue {
  start: number;
  end: number;
  text: string;
}

/** Keeps only the words of an SRT or WebVTT cue. Some SRT lines also carry ASS tags in braces. */
export function cueText(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/<[^>]*>|\{\\[^}]*\}/g, "")
    .replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g, (entity) => {
      switch (entity) {
        case "&amp;":
          return "&";
        case "&lt;":
          return "<";
        case "&gt;":
          return ">";
        case "&nbsp;":
          return "\u00a0";
        case "&lrm;":
          return "\u200e";
        default:
          return "\u200f";
      }
    })
    .trim();
}

export function embeddedCues(track: TextTrack): Cue[] {
  return Array.from(track.cues ?? [])
    .flatMap((cue) => {
      if (!("text" in cue) || typeof cue.text !== "string") return [];
      const text = cueText(cue.text);
      return text && cue.endTime > cue.startTime
        ? [{ start: cue.startTime, end: cue.endTime, text }]
        : [];
    })
    .sort((a, b) => a.start - b.start);
}

export function embeddedTracks(video: HTMLVideoElement) {
  const tracks = Array.from(video.textTracks ?? []).filter(
    (track) => track.kind === "subtitles" || track.kind === "captions",
  );
  // Hidden activates cue delivery without also showing the browser's own text layer.
  for (const track of tracks) {
    if (track.mode !== "hidden") track.mode = "hidden";
  }
  return tracks;
}

/** A provider-controlled tag, kept only as a language code with an optional region, else "?". */
export function safeTag(value: unknown) {
  return typeof value === "string" &&
    /^[A-Za-z]{2,3}(?:[-_](?:[A-Za-z]{2}|\d{3}))?$/.test(value)
    ? value.toLowerCase()
    : value === "" || value === undefined
      ? "∅"
      : "?";
}

const TRACK_KINDS = new Set([
  "",
  "main",
  "alternative",
  "translation",
  "commentary",
  "descriptions",
  "main-desc",
  "subtitles",
  "captions",
  "chapters",
  "metadata",
  "sign",
]);

/**
 * Title-free, address-free summary of what the player exposes, read aloud by the owner
 * when subtitles are missing: every text and audio track (kind, language, mode, cues),
 * the external files the provider listed, and whether webOS assigned a media ID.
 */
export function trackDiagnostic(video: HTMLVideoElement, sources: TextSources) {
  const kind = (value: string) => (TRACK_KINDS.has(value) ? value || "∅" : "?");
  const text = Array.from(video.textTracks ?? []).map(
    (track) =>
      `${kind(track.kind)}/${safeTag(track.language)}/${track.mode}/${track.cues?.length ?? "–"}`,
  );
  const audio = audioTracks(video).map(
    (track) => `${kind(track.kind)}/${safeTag(track.language)}`,
  );
  const external =
    sources.status === "listed"
      ? `listés ${sources.eligible.length} utilisables, ${sources.ineligible} ignorés`
      : "non listés";
  const media = (video as { mediaId?: unknown }).mediaId;
  return [
    `Diagnostic : texte ${text.length}${text.length ? ` [${text.join(", ")}]` : ""}`,
    `audio ${audio.length}${audio.length ? ` [${audio.join(", ")}]` : ""}`,
    `fichiers externes ${external}`,
    `mediaId ${typeof media === "string" && media ? "oui" : "non"}`,
  ].join(" · ");
}

function timestamp(raw: string) {
  const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(raw);
  if (!match) return NaN;
  const [, hours, minutes, seconds, millis] = match;
  return (
    Number(hours ?? 0) * 3600 +
    Number(minutes) * 60 +
    Number(seconds) +
    Number(millis) / 1000
  );
}

export function parseSubtitles(
  input: string,
  format: TextSource["format"],
): Cue[] {
  const normalized = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (format === "vtt" && !/^WEBVTT(?:[ \t][^\n]*)?\n/.test(normalized))
    return [];
  return normalized
    .trim()
    .split(/\n[ \t]*\n/)
    .flatMap((block) => {
      const lines = block.split("\n");
      if (
        format === "vtt" &&
        /^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])
      )
        return [];
      const timingLine = lines[0].includes("-->") ? 0 : 1;
      const match = /^(\S+)[ \t]+-->[ \t]+(\S+)(?:[ \t].*)?$/.exec(
        lines[timingLine] ?? "",
      );
      if (!match) return [];
      const start = timestamp(match[1]);
      const end = timestamp(match[2]);
      const text = cueText(lines.slice(timingLine + 1).join("\n"));
      return end > start && text ? [{ start, end, text }] : [];
    })
    .sort((a, b) => a.start - b.start);
}

export async function readSidecar(source: TextSource, signal: AbortSignal) {
  const response = await fetch(source.url, {
    signal,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) {
    await response.body?.cancel();
    return [];
  }
  return parseSubtitles(await response.text(), source.format);
}

export function cueAt(cues: Cue[], time: number, tenths: number) {
  const offset = tenths / 10;
  const active: string[] = [];
  for (const cue of cues) {
    if (time < cue.start + offset) break;
    if (time < cue.end + offset) active.push(cue.text);
  }
  return active.join("\n");
}
