import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

// Generates the short, license-free synthetic clips used by the capability probe.
// Video is ffmpeg's test pattern; audio is a sine tone (440 Hz for French, 880 Hz for English).
// Run: node scripts/make-clips.mjs (requires ffmpeg on PATH).

const OUT = join(import.meta.dirname, "..", "public", "media");
const SECONDS = "6";
const VIDEO = [
  "-f",
  "lavfi",
  "-i",
  `testsrc2=size=320x180:rate=10:duration=${SECONDS}`,
];
const tone = (hz) => [
  "-f",
  "lavfi",
  "-i",
  `sine=frequency=${hz}:duration=${SECONDS}`,
];
const H264 = [
  "-c:v",
  "libx264",
  "-profile:v",
  "main",
  "-pix_fmt",
  "yuv420p",
  "-b:v",
  "60k",
];
const AAC = ["-c:a", "aac", "-b:a", "48k", "-ac", "2"];
const META = ["-fflags", "+bitexact", "-map_metadata", "-1"];

const subtitles = (lines) =>
  `WEBVTT\n\n${lines
    .map(
      (text, index) =>
        `00:00:0${index * 2}.000 --> 00:00:0${index * 2 + 1}.900\n${text}\n`,
    )
    .join("\n")}`;
const SRT_FR =
  "1\n00:00:00,000 --> 00:00:02,900\nSous-titre intégré FR\n\n2\n00:00:03,000 --> 00:00:05,900\nDeuxième ligne FR\n";
const ASS_EN = `[Script Info]
ScriptType: v4.00+
PlayResX: 320
PlayResY: 180

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BorderStyle, Outline, Alignment, MarginV
Style: Default,Arial,16,&H00FFFFFF,&H00000000,1,1,2,10

[Events]
Format: Layer, Start, End, Style, Text
Dialogue: 0,0:00:00.00,0:00:02.90,Default,Embedded subtitle EN
Dialogue: 0,0:00:03.00,0:00:05.90,Default,Second line EN
`;

const clips = {
  "h264-aac.mp4": [
    ...VIDEO,
    ...tone(440),
    ...H264,
    ...AAC,
    "-movflags",
    "+faststart",
  ],
  "hevc-aac.mp4": [
    ...VIDEO,
    ...tone(440),
    "-c:v",
    "libx265",
    "-tag:v",
    "hvc1",
    "-pix_fmt",
    "yuv420p",
    "-b:v",
    "60k",
    "-x265-params",
    "log-level=error",
    ...AAC,
    "-movflags",
    "+faststart",
  ],
  "vp9-opus.webm": [
    ...VIDEO,
    ...tone(440),
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "60k",
    "-c:a",
    "libopus",
    "-b:a",
    "48k",
  ],
  "av1-aac.mp4": [
    ...VIDEO,
    ...tone(440),
    "-c:v",
    "libsvtav1",
    "-pix_fmt",
    "yuv420p",
    "-b:v",
    "60k",
    ...AAC,
    "-movflags",
    "+faststart",
  ],
  // Two audio tracks and an mov_text subtitle in MP4.
  "tracks.mp4": [
    ...VIDEO,
    ...tone(440),
    ...tone(880),
    "-i",
    "subs-fr.srt",
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-map",
    "2:a",
    "-map",
    "3:s",
    ...H264,
    ...AAC,
    "-c:s",
    "mov_text",
    "-metadata:s:a:0",
    "language=fra",
    "-metadata:s:a:0",
    "title=Français",
    "-metadata:s:a:1",
    "language=eng",
    "-metadata:s:a:1",
    "title=English",
    "-metadata:s:s:0",
    "language=fra",
    "-movflags",
    "+faststart",
  ],
  // The main question: MKV with FR AAC + EN AC3 audio and embedded SRT + ASS subtitles.
  "tracks.mkv": [
    ...VIDEO,
    ...tone(440),
    ...tone(880),
    "-i",
    "subs-fr.srt",
    "-i",
    "subs-en.ass",
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-map",
    "2:a",
    "-map",
    "3:s",
    "-map",
    "4:s",
    ...H264,
    "-c:a:0",
    "aac",
    "-b:a:0",
    "48k",
    "-c:a:1",
    "ac3",
    "-b:a:1",
    "96k",
    "-ac",
    "2",
    "-c:s:0",
    "srt",
    "-c:s:1",
    "ass",
    "-metadata:s:a:0",
    "language=fre",
    "-metadata:s:a:0",
    "title=Français",
    "-metadata:s:a:1",
    "language=eng",
    "-metadata:s:a:1",
    "title=English",
    "-metadata:s:s:0",
    "language=fre",
    "-metadata:s:s:1",
    "language=eng",
  ],
};

// One MKV per audio codec, with H.264 video so each file is a realistic movie container.
const AUDIO = {
  aac: ["-c:a", "aac", "-b:a", "48k"],
  ac3: ["-c:a", "ac3", "-b:a", "96k"],
  eac3: ["-c:a", "eac3", "-b:a", "96k"],
  dts: ["-c:a", "dca", "-strict", "-2", "-b:a", "384k"],
  truehd: ["-c:a", "truehd", "-strict", "-2"],
  opus: ["-c:a", "libopus", "-b:a", "48k"],
  flac: ["-c:a", "flac"],
};
for (const [name, args] of Object.entries(AUDIO)) {
  clips[`audio-${name}.mkv`] = [
    ...VIDEO,
    ...tone(440),
    ...H264,
    ...args,
    "-ac",
    "2",
  ];
}

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "subs-fr.srt"), SRT_FR);
writeFileSync(join(OUT, "subs-en.ass"), ASS_EN);
writeFileSync(
  join(OUT, "subs-fr.vtt"),
  subtitles([
    "Sous-titre externe FR",
    "Deuxième ligne FR",
    "Troisième ligne FR",
  ]),
);
writeFileSync(
  join(OUT, "subs-en.vtt"),
  subtitles(["External subtitle EN", "Second line EN", "Third line EN"]),
);

for (const [name, args] of Object.entries(clips)) {
  const result = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", ...args, ...META, name],
    { cwd: OUT, stdio: "inherit" },
  );
  if (result.status !== 0) {
    throw new Error(`ffmpeg failed for ${name}`);
  }
  process.stdout.write(`${name}\n`);
}
