// Pure helpers and types for the capability report. No DOM access here, so they are unit tested.

export interface TrackInfo {
  language: string;
  label: string;
  kind: string;
  active: boolean;
}

export interface ClipResult {
  id: string;
  label: string;
  file: string;
  metadata: boolean;
  plays: boolean;
  error?: string;
  duration?: number;
  width?: number;
  height?: number;
  audioTracks?: TrackInfo[] | null;
  textTracks?: TrackInfo[];
  // Chromium decoder counters; they may stay at 0 when the TV decodes outside the browser.
  audioBytes?: number;
  videoBytes?: number;
}

export interface Step {
  step: string;
  ok: boolean;
  detail: string;
}

export interface MimeResult {
  label: string;
  type: string;
  canPlayType: string;
  mediaSource: boolean | null;
}

export interface Report {
  schema: 1;
  app: string;
  finishedAt: string;
  environment: {
    userAgent: string;
    chromium: string | null;
    webos: string | null;
    screen: string;
  };
  features: Record<string, boolean>;
  mime: MimeResult[];
  clips: ClipResult[];
  externalVtt: Step[];
  switching: Record<string, Step[]>;
}

export function chromiumVersion(userAgent: string): string | null {
  return /(?:Chrome|Chromium)\/(\d+(?:\.\d+)*)/.exec(userAgent)?.[1] ?? null;
}

// webOS user agents carry "Web0S"; the exact platform release is not always present.
export function webosHint(userAgent: string): string | null {
  return /Web0S[^;)]*/.exec(userAgent)?.[0].trim() ?? null;
}

export const MIME_TYPES: ReadonlyArray<[string, string]> = [
  ["H.264 (MP4)", 'video/mp4; codecs="avc1.4D401E"'],
  ["HEVC hvc1 (MP4)", 'video/mp4; codecs="hvc1.1.6.L93.B0"'],
  ["HEVC hev1 (MP4)", 'video/mp4; codecs="hev1.1.6.L93.B0"'],
  ["AV1 (MP4)", 'video/mp4; codecs="av01.0.05M.08"'],
  ["VP9 (WebM)", 'video/webm; codecs="vp9"'],
  ["VP9 profil 0 (WebM)", 'video/webm; codecs="vp09.00.10.08"'],
  ["AAC", 'audio/mp4; codecs="mp4a.40.2"'],
  ["AC3", 'audio/mp4; codecs="ac-3"'],
  ["EAC3", 'audio/mp4; codecs="ec-3"'],
  ["DTS", 'audio/mp4; codecs="dtsc"'],
  ["DTS-HD", 'audio/mp4; codecs="dtsh"'],
  ["TrueHD", 'audio/mp4; codecs="mlpa"'],
  ["Opus (WebM)", 'audio/webm; codecs="opus"'],
  ["Opus (MP4)", 'audio/mp4; codecs="opus"'],
  ["FLAC (MP4)", 'audio/mp4; codecs="flac"'],
  ["MKV", "video/x-matroska"],
  ["MKV H.264", 'video/x-matroska; codecs="avc1.4D401E"'],
  ["MKV audio", "audio/x-matroska"],
  ["HLS", "application/vnd.apple.mpegurl"],
];

export interface ClipSpec {
  id: string;
  label: string;
  file: string;
  vtt?: boolean;
  switching?: boolean;
}

export const CLIPS: ReadonlyArray<ClipSpec> = [
  { id: "h264", label: "MP4 H.264 + AAC", file: "h264-aac.mp4", vtt: true },
  { id: "hevc", label: "MP4 HEVC + AAC", file: "hevc-aac.mp4" },
  { id: "av1", label: "MP4 AV1 + AAC", file: "av1-aac.mp4" },
  { id: "vp9", label: "WebM VP9 + Opus", file: "vp9-opus.webm" },
  {
    id: "mp4-tracks",
    label: "MP4 2 pistes audio + sous-titres",
    file: "tracks.mp4",
    switching: true,
  },
  {
    id: "mkv-tracks",
    label: "MKV AAC FR + AC3 EN + SRT/ASS",
    file: "tracks.mkv",
    switching: true,
  },
  { id: "mkv-aac", label: "MKV audio AAC", file: "audio-aac.mkv" },
  { id: "mkv-ac3", label: "MKV audio AC3", file: "audio-ac3.mkv" },
  { id: "mkv-eac3", label: "MKV audio EAC3", file: "audio-eac3.mkv" },
  { id: "mkv-dts", label: "MKV audio DTS", file: "audio-dts.mkv" },
  { id: "mkv-truehd", label: "MKV audio TrueHD", file: "audio-truehd.mkv" },
  { id: "mkv-opus", label: "MKV audio Opus", file: "audio-opus.mkv" },
  { id: "mkv-flac", label: "MKV audio FLAC", file: "audio-flac.mkv" },
];

// Accepts only a plain http(s) URL without credentials, so a launch parameter cannot smuggle
// secrets or other schemes. The URL itself is never displayed or logged.
export function collectorUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 200) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

// webOS passes launch parameters as a JSON string in PalmSystem.launchParams.
export function launchCollector(params: unknown): string | null {
  if (typeof params === "string") {
    try {
      return launchCollector(JSON.parse(params));
    } catch {
      return null;
    }
  }
  if (params && typeof params === "object" && "collector" in params) {
    return collectorUrl((params as { collector: unknown }).collector);
  }
  return null;
}

export function summarize(report: Pick<Report, "clips">) {
  const failed = report.clips
    .filter((clip) => !clip.plays)
    .map((clip) => clip.label);
  return {
    passed: report.clips.length - failed.length,
    total: report.clips.length,
    failed,
  };
}
