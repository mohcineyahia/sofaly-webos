import {
  CLIPS,
  MIME_TYPES,
  chromiumVersion,
  webosHint,
  type ClipResult,
  type ClipSpec,
  type MimeResult,
  type Report,
  type Step,
  type TrackInfo,
} from "./report";

// Runs the capability probe in the browser. Results are raw observations: when a property is not
// exposed the report says so instead of guessing.

interface MediaTrack {
  language: string;
  label: string;
  kind: string;
  enabled: boolean;
}
interface MediaTrackList {
  length: number;
  [index: number]: MediaTrack;
}
type ProbedVideo = HTMLVideoElement & {
  audioTracks?: MediaTrackList;
  webkitAudioDecodedByteCount?: number;
  webkitVideoDecodedByteCount?: number;
};

const MEDIA = "media/";
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function waitEvent(
  target: EventTarget,
  ok: string[],
  fail: string[],
  timeout: number,
): Promise<string> {
  return new Promise((resolve) => {
    const names = [...ok, ...fail];
    const finish = (name: string) => {
      clearTimeout(timer);
      for (const event of names)
        target.removeEventListener(event, handlers[event]);
      resolve(name);
    };
    const handlers: Record<string, () => void> = {};
    for (const event of names) {
      handlers[event] = () => finish(event);
      target.addEventListener(event, handlers[event]);
    }
    const timer = setTimeout(() => finish("timeout"), timeout);
  });
}

function audioTracks(video: ProbedVideo): TrackInfo[] | null {
  const list = video.audioTracks;
  if (!list) return null;
  const tracks: TrackInfo[] = [];
  for (let i = 0; i < list.length; i++) {
    const track = list[i];
    tracks.push({
      language: track.language,
      label: track.label,
      kind: track.kind,
      active: track.enabled,
    });
  }
  return tracks;
}

function textTracks(video: HTMLVideoElement): TrackInfo[] {
  return Array.from(video.textTracks).map((track) => ({
    language: track.language,
    label: track.label,
    kind: track.kind,
    active: track.mode === "showing",
  }));
}

// Playback counts as working when the current time advances by half a second.
async function advances(video: HTMLVideoElement, timeout = 4000) {
  const start = video.currentTime;
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (video.currentTime - start >= 0.5) return true;
    await sleep(100);
  }
  return false;
}

function mediaError(video: HTMLVideoElement): string | undefined {
  const error = video.error;
  return error
    ? `MediaError ${error.code}${error.message ? `: ${error.message}` : ""}`
    : undefined;
}

function createVideo(host: HTMLElement, file: string): ProbedVideo {
  const video = document.createElement("video") as ProbedVideo;
  video.preload = "auto";
  video.volume = 0.2;
  video.src = MEDIA + file;
  host.replaceChildren(video);
  return video;
}

async function playClip(spec: ClipSpec, host: HTMLElement) {
  const video = createVideo(host, spec.file);
  const result: ClipResult = {
    id: spec.id,
    label: spec.label,
    file: spec.file,
    metadata: false,
    plays: false,
  };
  const loaded = await waitEvent(video, ["loadedmetadata"], ["error"], 10000);
  result.metadata = loaded === "loadedmetadata";
  if (!result.metadata) {
    result.error = mediaError(video) ?? loaded;
    return { video, result };
  }
  result.duration = Math.round(video.duration * 10) / 10;
  result.width = video.videoWidth;
  result.height = video.videoHeight;
  result.audioTracks = audioTracks(video);
  result.textTracks = textTracks(video);
  try {
    // play() may never settle when the decoder stalls, so its start is bounded too.
    const started = await Promise.race([
      video.play().then(() => true),
      sleep(5000).then(() => false),
    ]);
    if (started) {
      result.plays = await advances(video);
    } else {
      video.pause();
      result.error = "démarrage bloqué";
    }
  } catch (error) {
    result.error = error instanceof Error ? error.name : "play() refusé";
  }
  if (!result.plays && !result.error)
    result.error = mediaError(video) ?? "lecture figée";
  return { video, result };
}

function decodedBytes(video: ProbedVideo, result: ClipResult) {
  if (typeof video.webkitAudioDecodedByteCount === "number") {
    result.audioBytes = video.webkitAudioDecodedByteCount;
  }
  if (typeof video.webkitVideoDecodedByteCount === "number") {
    result.videoBytes = video.webkitVideoDecodedByteCount;
  }
}

function selectAudio(video: ProbedVideo, language: string): boolean {
  const list = video.audioTracks;
  if (!list) return false;
  let index = -1;
  for (let i = 0; i < list.length; i++) {
    if (list[i].language.startsWith(language)) index = i;
  }
  if (index < 0) return false;
  for (let i = 0; i < list.length; i++) list[i].enabled = i === index;
  return list[index].enabled;
}

// FR -> EN -> FR before a seek, then again after it, checking the enabled flag reads back and
// playback keeps advancing. The probe cannot hear the audio: the report notes that limit.
async function switching(video: ProbedVideo): Promise<Step[]> {
  const steps: Step[] = [];
  if (!video.audioTracks || video.audioTracks.length < 2) {
    return [
      {
        step: "pistes audio",
        ok: false,
        detail: video.audioTracks
          ? `${video.audioTracks.length} piste(s) exposée(s)`
          : "audioTracks absent",
      },
    ];
  }
  const record = async (step: string, language: string) => {
    const selected = selectAudio(video, language);
    const moving = await advances(video, 3000);
    steps.push({
      step,
      ok: selected && moving,
      detail: `${selected ? "piste active" : "sélection refusée"}, ${moving ? "lecture continue" : "lecture figée"}`,
    });
  };
  await record("avant seek : EN", "en");
  await record("avant seek : FR", "fr");
  video.currentTime = 1;
  const seeked = await waitEvent(video, ["seeked"], ["error"], 5000);
  steps.push({ step: "seek à 1 s", ok: seeked === "seeked", detail: seeked });
  await record("après seek : EN", "en");
  await record("après seek : FR", "fr");
  return steps;
}

async function embeddedText(video: HTMLVideoElement): Promise<Step[]> {
  const steps: Step[] = [];
  for (const track of Array.from(video.textTracks)) {
    track.mode = "showing";
    await sleep(800);
    steps.push({
      step: `sous-titre intégré ${track.language || "?"}`,
      ok: (track.cues?.length ?? 0) > 0,
      detail: `${track.cues?.length ?? 0} réplique(s)`,
    });
    track.mode = "disabled";
  }
  return steps;
}

async function externalVtt(video: HTMLVideoElement): Promise<Step[]> {
  const steps: Step[] = [];
  for (const [language, file] of [
    ["fr", "subs-fr.vtt"],
    ["en", "subs-en.vtt"],
  ]) {
    const element = document.createElement("track");
    element.kind = "subtitles";
    element.srclang = language;
    element.label = language.toUpperCase();
    element.src = MEDIA + file;
    video.append(element);
    for (const track of Array.from(video.textTracks)) track.mode = "disabled";
    element.track.mode = "showing";
    const loaded = await waitEvent(element, ["load"], ["error"], 5000);
    const cues = element.track.cues?.length ?? 0;
    steps.push({
      step: `WebVTT externe ${language.toUpperCase()}`,
      ok: loaded === "load" && cues > 0,
      detail: `${loaded}, ${cues} réplique(s)`,
    });
  }
  return steps;
}

function environment() {
  const userAgent = navigator.userAgent;
  const bridge = window as unknown as {
    webOSSystem?: { deviceInfo?: string };
    PalmSystem?: { deviceInfo?: string };
  };
  let webos = webosHint(userAgent);
  try {
    const info = JSON.parse(
      bridge.webOSSystem?.deviceInfo ?? bridge.PalmSystem?.deviceInfo ?? "{}",
    ) as { platformVersion?: string; modelName?: string };
    if (info.platformVersion) {
      webos = `${info.platformVersion}${info.modelName ? ` (${info.modelName})` : ""}`;
    }
  } catch {
    // Keep the user agent hint.
  }
  return {
    userAgent,
    chromium: chromiumVersion(userAgent),
    webos,
    screen: `${screen.width}x${screen.height} @${window.devicePixelRatio}`,
  };
}

function features(): Record<string, boolean> {
  const media = HTMLMediaElement.prototype;
  return {
    audioTracks: "audioTracks" in media,
    videoTracks: "videoTracks" in media,
    textTracks: "textTracks" in media,
    MediaSource: "MediaSource" in window,
    ManagedMediaSource: "ManagedMediaSource" in window,
    EME: "requestMediaKeySystemAccess" in navigator,
    requestVideoFrameCallback:
      "requestVideoFrameCallback" in HTMLVideoElement.prototype,
  };
}

function mimeSupport(): MimeResult[] {
  const video = document.createElement("video");
  const source = (
    window as { MediaSource?: { isTypeSupported(type: string): boolean } }
  ).MediaSource;
  return MIME_TYPES.map(([label, type]) => ({
    label,
    type,
    canPlayType: video.canPlayType(type),
    mediaSource: source ? source.isTypeSupported(type) : null,
  }));
}

function stop(video: HTMLVideoElement) {
  video.pause();
  video.removeAttribute("src");
  video.load();
}

// Runs every check in sequence. Setting cancel.cancelled stops after the current step and
// resolves null, so an abandoned run never reports.
export async function runProbe(
  app: string,
  host: HTMLElement,
  progress: (done: number, total: number, label: string) => void,
  cancel: { cancelled: boolean } = { cancelled: false },
): Promise<Report | null> {
  const report: Report = {
    schema: 1,
    app,
    finishedAt: "",
    environment: environment(),
    features: features(),
    mime: mimeSupport(),
    clips: [],
    externalVtt: [],
    switching: {},
  };
  for (const [index, spec] of CLIPS.entries()) {
    if (cancel.cancelled) break;
    progress(index, CLIPS.length, spec.label);
    const { video, result } = await playClip(spec, host);
    if (cancel.cancelled) {
      stop(video);
      break;
    }
    decodedBytes(video, result);
    report.clips.push(result);
    if (result.metadata && spec.switching) {
      report.switching[spec.id] = [
        ...(await switching(video)),
        ...(await embeddedText(video)),
      ];
    }
    if (result.metadata && spec.vtt) {
      report.externalVtt = await externalVtt(video);
    }
    stop(video);
  }
  host.replaceChildren();
  if (cancel.cancelled) return null;
  progress(CLIPS.length, CLIPS.length, "");
  report.finishedAt = new Date().toISOString();
  return report;
}
