import {
  streamUrl,
  type Ref,
  type TextSource,
  type TextSources,
} from "../api/catalog";
import { XtreamError } from "../api/errors";
import {
  audioConfirmed,
  audioIdentity,
  audioInventory,
  audioTracks,
  cueAt,
  embeddedCues,
  embeddedTracks,
  languageOf,
  matchingTrack,
  preferredAudio,
  readSidecar,
  requestAudio,
  safeTag,
  subtitleIdentity,
  TRACK_TIMEOUT_MS,
  trackDiagnostic,
  type AudioTrack,
  type Cue,
  type SubtitleChoice,
  type TrackIdentity,
  type TrackIntent,
} from "../player/tracks";
import { mkvText, type MkvText } from "../player/mkv-text";
import {
  isPlainText,
  maybeReadable,
  nativeText,
  type NativeText,
  type NativeTextTrack,
} from "../player/native-text";
import { LANGUAGES, readLanguages, type Language } from "../store/languages";
import {
  readSubtitleStyle,
  saveSubtitleStyle,
  SUBTITLE_SIZES,
  type SubtitleSize,
  type SubtitleStyle,
} from "../store/subtitle-style";
import { readTrackIntent, saveTrackIntent } from "../store/track-preferences";
import {
  SAVE_INTERVAL,
  canResume,
  isWatched,
  readWatchEntry,
  resumePoint,
  saveNextEpisode,
  saveWatchProgress,
  watchKey,
  type WatchId,
  type WatchEntry,
  type WatchSample,
} from "../store/watch-history";
import { PERSONAL_CHANGED, type App } from "./app";
import { languageName, messages } from "./i18n";
import { episodePlayable, type EpisodeOrigin } from "./episode";
import { toKey } from "./keys";
import {
  nextEpisode,
  nextHistory,
  sameNextHistory,
  type EpisodeId,
} from "./next-episode";
import { action, FocusList, followFocus, type Screen } from "./stack";

export interface Playable {
  title: string;
  type: "movie" | "series";
  id: Ref;
  extension: string;
  textSources: TextSources;
  watch?: WatchId;
  resume?: WatchSample;
  episodeOrigin?: EpisodeOrigin;
  trackIntent?: TrackIntent;
}

type BeforePlay = (signal: AbortSignal) => Promise<(() => void) | null>;
type Channel = "audio" | "subtitles";
type AudioRetry = { identity: TrackIdentity; explicit: boolean };
/** Panels opened from an entry of Subtitles; Back returns to that entry. */
type SubtitleSetting = "timing" | "size";
type PanelName = Channel | SubtitleSetting;
type Selection = {
  label: string;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
  state: "pending" | "timeout" | "rejected";
  retry: () => void;
  /** Explains a failure more precisely; the picture is then cleared after a while. */
  reason?: string;
  quiet?: boolean;
};

const copy = messages(
  {
    names: {
      audio: "Audio",
      subtitles: "Sous-titres",
      timing: "Décalage",
      size: "Taille",
    } as Record<PanelName, string>,
    sizes: SUBTITLE_SIZES as Record<SubtitleSize, string>,
    decimal: ",",
    position: "Position",
    pause: "Pause",
    resume: "Reprendre",
    retry: "Réessayer",
    back: "Retour",
    cancel: "Annuler",
    watchAgain: "Revoir",
    startOver: "Recommencer",
    unknownTrack: (n: number) => `Piste ${n} (langue inconnue)`,
    trackNumber: (label: string, n: number) => `${label} · piste ${n}`,
    embedded: (label: string) => `${label} · intégré`,
    external: (label: string) => `${label} · fichier externe`,
    embeddedBy: (label: string, by: string) => `${label} · intégré (${by})`,
    languagesUnreadable: "Préférences de langue illisibles.",
    trackNotSaved: (name: string) => `${name} : choix non mémorisé.`,
    styleNotSaved: "Réglage appliqué à cette lecture, mais non enregistré.",
    progressNotSaved: "La progression n’a pas pu être enregistrée.",
    opening: "Ouverture de la vidéo…",
    resuming: "Reprise de la vidéo…",
    starting: "Démarrage de la vidéo…",
    retryNotFound: "La piste à réessayer n’a pas été trouvée.",
    noAudioSetup:
      "Le lecteur n’a pas pu établir les pistes audio. Le format ou le codec peut ne pas être pris en charge.",
    noAddress: "L’adresse de lecture ne peut pas être établie.",
    resumeFailed: "La reprise de la vidéo a échoué.",
    seekUnavailable: "Le saut n’est pas disponible pour cette vidéo.",
    finished: "Lecture terminée.",
    nextUnverified: "L’épisode suivant n’a pas pu être vérifié.",
    nextChanged: "L’épisode suivant ou sa progression a changé.",
    nextSearching: "Recherche de l’épisode suivant…",
    nextHistoryUnverified:
      "L’historique de l’épisode suivant n’a pas pu être vérifié.",
    nextChecking: "Vérification de l’épisode suivant…",
    nextHeading: "Épisode suivant",
    playNow: "Lire maintenant",
    nextIn: (title: string, seconds: number) => `${title} · Dans ${seconds} s`,
    seekUnconfirmed: "Le saut n’est pas confirmé.",
    seekRefused: "Le saut a été refusé par le lecteur.",
    stalled: "La lecture ne progresse plus.",
    confirming: (label: string) => `${label} : confirmation en cours…`,
    because: (label: string, reason: string) => `${label} : ${reason}`,
    timedOut: (label: string) =>
      `${label} : changement non confirmé après 5 s.`,
    refused: (label: string) => `${label} : changement impossible.`,
    openToRetry: (name: string) => `Ouvrez ${name} pour Réessayer ou Retour.`,
    chooseAudio: (reason: string) =>
      `${reason} Choisissez la piste audio pour cette lecture.`,
    retryUnavailable: "La piste à réessayer n’est pas disponible.",
    retryAvailable: "La piste à réessayer est disponible.",
    retryMultiple: "Plusieurs pistes correspondent à celle à réessayer.",
    noAudio: "Aucune piste audio lisible n’est disponible.",
    audioFallback: (language: string, track: string) =>
      `${language} indisponible au démarrage : ${track} a été choisie.`,
    resumeImpossible:
      "La reprise à la position enregistrée n’est pas possible.",
    notStarted: "La vidéo n’a pas démarré.",
    playerNotStarted: "Le lecteur n’a pas démarré la vidéo.",
    subtitlesMultiple: (language: string) =>
      `Plusieurs sous-titres correspondent à ${language}. Choisissez une piste.`,
    subtitlesNoFile: (language: string) =>
      `Sous-titres ${language} : aucun fichier utilisable confirmé.`,
    subtitlesUnavailable: (language: string) =>
      `Sous-titres ${language} indisponibles.`,
    subtitlesUnknown: (language: string) =>
      `Sous-titres ${language} : disponibilité inconnue.`,
    stoppedToTv:
      "lecture par Sofaly arrêtée. L’affichage est rendu à la TV, qui peut omettre des répliques.",
    stoppedToTvText:
      "lecture par Sofaly arrêtée. L’affichage est rendu à la TV, sans décalage possible.",
    stoppedRead:
      "lecture par Sofaly arrêtée. Seules les répliques déjà lues s’affichent.",
    subtitlesOff: "Sous-titres désactivés",
    audioUnconfirmed: "Piste active non confirmée.",
    turnOff: "Désactiver",
    retryPreferred: "Réessayer la langue préférée",
    retryTv: "Réessayer les pistes TV",
    background: "Fond noir",
    on: "Activé",
    off: "Désactivé",
    tvSizes:
      "La TV affiche ces sous-titres : Petite et Moyenne y ont la même taille.",
    timingNative:
      "Le décalage n’est pas disponible pour les sous-titres intégrés affichés par la TV.",
    timingInfo: (clock: string) =>
      `Décalage : ${clock} · Gauche : trop tard · Droite : trop tôt`,
    step: (value: string) => `Pas : ${value} s`,
    adjustHint: "Ajuster avec Gauche / Droite",
    reset: "Remettre à zéro",
    timingNeedsText: "Activez un sous-titre lisible pour ajuster son décalage.",
    unsupported: "Le lecteur ne reconnaît pas le fichier ou son codec.",
    inaccessible: "La vidéo n’est pas accessible.",
  },
  {
    names: {
      audio: "Audio",
      subtitles: "Subtitles",
      timing: "Timing",
      size: "Size",
    },
    sizes: { small: "Small", medium: "Medium", large: "Large" },
    decimal: ".",
    position: "Position",
    pause: "Pause",
    resume: "Resume",
    retry: "Retry",
    back: "Back",
    cancel: "Cancel",
    watchAgain: "Watch again",
    startOver: "Start over",
    unknownTrack: (n: number) => `Track ${n} (unknown language)`,
    trackNumber: (label: string, n: number) => `${label} · track ${n}`,
    embedded: (label: string) => `${label} · embedded`,
    external: (label: string) => `${label} · external file`,
    embeddedBy: (label: string, by: string) => `${label} · embedded (${by})`,
    languagesUnreadable: "Language preferences cannot be read.",
    trackNotSaved: (name: string) => `${name}: choice not saved.`,
    styleNotSaved: "Setting applied to this playback but not saved.",
    progressNotSaved: "Your progress could not be saved.",
    opening: "Opening the video…",
    resuming: "Resuming the video…",
    starting: "Starting the video…",
    retryNotFound: "The track to retry was not found.",
    noAudioSetup:
      "The player could not set up the audio tracks. The format or codec may not be supported.",
    noAddress: "The playback address cannot be built.",
    resumeFailed: "The video could not resume.",
    seekUnavailable: "Seeking is not available for this video.",
    finished: "Playback finished.",
    nextUnverified: "The next episode could not be checked.",
    nextChanged: "The next episode or its progress has changed.",
    nextSearching: "Looking for the next episode…",
    nextHistoryUnverified: "The next episode's history could not be checked.",
    nextChecking: "Checking the next episode…",
    nextHeading: "Next episode",
    playNow: "Play now",
    nextIn: (title: string, seconds: number) => `${title} · In ${seconds} s`,
    seekUnconfirmed: "The seek was not confirmed.",
    seekRefused: "The player refused the seek.",
    stalled: "Playback is no longer progressing.",
    confirming: (label: string) => `${label}: confirming…`,
    because: (label: string, reason: string) => `${label}: ${reason}`,
    timedOut: (label: string) => `${label}: change not confirmed after 5 s.`,
    refused: (label: string) => `${label}: change not possible.`,
    openToRetry: (name: string) => `Open ${name} to Retry or go Back.`,
    chooseAudio: (reason: string) =>
      `${reason} Choose the audio track for this playback.`,
    retryUnavailable: "The track to retry is not available.",
    retryAvailable: "The track to retry is available.",
    retryMultiple: "Several tracks match the one to retry.",
    noAudio: "No playable audio track is available.",
    audioFallback: (language: string, track: string) =>
      `${language} was not available at start: ${track} was chosen.`,
    resumeImpossible: "Resuming from the saved position is not possible.",
    notStarted: "The video did not start.",
    playerNotStarted: "The player did not start the video.",
    subtitlesMultiple: (language: string) =>
      `Several subtitle tracks match ${language}. Choose a track.`,
    subtitlesNoFile: (language: string) =>
      `${language} subtitles: no usable file confirmed.`,
    subtitlesUnavailable: (language: string) =>
      `${language} subtitles are not available.`,
    subtitlesUnknown: (language: string) =>
      `${language} subtitles: availability unknown.`,
    stoppedToTv:
      "reading by Sofaly stopped. The TV now displays them and may skip lines.",
    stoppedToTvText:
      "reading by Sofaly stopped. The TV now displays them, without timing adjustment.",
    stoppedRead:
      "reading by Sofaly stopped. Only lines already read are shown.",
    subtitlesOff: "Subtitles off",
    audioUnconfirmed: "Active track not confirmed.",
    turnOff: "Turn off",
    retryPreferred: "Retry the preferred language",
    retryTv: "Retry the TV tracks",
    background: "Black background",
    on: "On",
    off: "Off",
    tvSizes:
      "The TV displays these subtitles: Small and Medium are the same size there.",
    timingNative:
      "Timing is not available for embedded subtitles displayed by the TV.",
    timingInfo: (clock: string) =>
      `Timing: ${clock} · Left: too late · Right: too early`,
    step: (value: string) => `Step: ${value} s`,
    adjustHint: "Adjust with Left / Right",
    reset: "Reset to zero",
    timingNeedsText: "Turn on a readable subtitle track to adjust its timing.",
    unsupported: "The player does not recognize the file or its codec.",
    inaccessible: "The video cannot be reached.",
  },
);
/**
 * The TV's own size step for each choice, nearest to the caption sizes in player.css. Its
 * smallest one is already as large as Sofaly's medium, so Small cannot go below it.
 */
const TV_SIZES: Record<SubtitleSize, number> = {
  small: 0,
  medium: 0,
  large: 1,
};
/** As dark as the box of Sofaly's own captions: 86 % of 255. */
const TV_BACKGROUND = 219;
const SVG_NS = "http://www.w3.org/2000/svg";

/** Play/Pause as a pictogram: two bars while playing, a triangle while paused. */
function transportIcon(): SVGSVGElement {
  const icon = document.createElementNS(SVG_NS, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.classList.add("player-icon");
  for (const [name, d] of [
    ["pause", "M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"],
    [
      "play",
      "M8 4.9v14.2a1 1 0 0 0 1.5.86l11.6-7.1a1 1 0 0 0 0-1.72L9.5 4.04A1 1 0 0 0 8 4.9z",
    ],
  ]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.classList.add(`player-icon-${name}`);
    icon.append(path);
  }
  return icon;
}
const MEDIA_TIMEOUT_MS = 10_000;
const REASON_MS = 10_000;
/** One press moves the target this far; a held key speeds up (see scrubStep). */
const JUMP_SECONDS = 10;
/** The seek starts once presses have stopped for this long. */
const SCRUB_IDLE_MS = 600;
/** How often a pending target checks whether the previous seek has landed. */
const SCRUB_RETRY_MS = 200;
/** Presses closer than this count as one held key when the TV does not flag repeats. */
const HOLD_GAP_MS = 150;
/** A held arrow with no keyup after this long counts as released. */
const HOLD_MAX_MS = 1_500;
const CHROME_HIDE_MS = 5_000;
const NEXT_EPISODE_MS = 10_000;

function scrubStep(heldMs: number) {
  return heldMs < 1_500 ? JUMP_SECONDS : heldMs < 4_000 ? 30 : 60;
}

/** "m:ss", or "h:mm:ss" from one hour. */
function clock(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

function trackLabel(
  track: { language: string; label?: string },
  index: number,
) {
  const code = languageOf(track.language);
  const language =
    code &&
    (Object.hasOwn(LANGUAGES, code)
      ? languageName(code as Language)
      : code.toUpperCase());
  const label = track.label?.trim();
  if (!label) return language || copy().unknownTrack(index + 1);
  const normalizedLabel = label.toLowerCase();
  if (
    language &&
    normalizedLabel !== language.toLowerCase() &&
    normalizedLabel !== code
  )
    return `${label} · ${language}`;
  return label;
}

function distinctLabels(labels: string[]) {
  return labels.map((label, i) =>
    labels.indexOf(label) === labels.lastIndexOf(label)
      ? label
      : copy().trackNumber(label, i + 1),
  );
}

function subtitleLanguage(choice: SubtitleChoice) {
  return languageOf(
    choice.kind === "external" ? choice.source.language : choice.track.language,
  );
}

function subtitleLabel(choice: SubtitleChoice, index: number) {
  return choice.kind === "embedded"
    ? copy().embedded(trackLabel(choice.track, index))
    : choice.kind === "external"
      ? copy().external(trackLabel(choice.source, index))
      : copy().embeddedBy(
          trackLabel(choice.track, choice.track.index),
          choice.kind === "native" ? "TV" : "Sofaly",
        );
}

/** The TV's track number, whether the TV or Sofaly draws it. */
function tvIndex(choice: SubtitleChoice | null) {
  return choice?.kind === "native" || choice?.kind === "mkv"
    ? choice.track.index
    : undefined;
}

function isChannel(name: PanelName): name is Channel {
  return name === "audio" || name === "subtitles";
}

function sameSubtitle(a: SubtitleChoice | null, b: SubtitleChoice | null) {
  if (a?.kind === "embedded" && b?.kind === "embedded")
    return a.track === b.track;
  if (tvIndex(a) !== undefined) return tvIndex(a) === tvIndex(b);
  if (a?.kind === "external" && b?.kind === "external")
    return a.source === b.source;
  return a === null && b === null;
}

/** The latest successor lookup per account and episode, shared by every player. */
const nextLookups = new Map<string, number>();

export function playback(
  app: App,
  item: Playable,
  audioRetry?: AudioRetry,
  /** Whether Sofaly may read embedded text itself without being asked again. */
  readsText = true,
  /** TV numbers of the tracks already known to be ASS or SSA. */
  assTracks: ReadonlySet<number> = new Set(),
  beforePlay?: BeforePlay,
): Screen {
  const active = app.account;
  if (!active) throw new Error("No configured account");
  const { account, scope } = active;
  const { value: defaults, unreadable } = readLanguages(app.storage, scope);
  const remembered =
    item.watch && readTrackIntent(app.storage, scope, item.watch);
  const wantedAudio = remembered?.audio ?? item.trackIntent?.audio;
  const wantedSubtitles =
    remembered?.subtitles === undefined
      ? item.trackIntent?.subtitles
      : remembered.subtitles;
  const element = document.createElement("section");
  element.className = "screen player";
  const video = document.createElement("video");
  video.tabIndex = -1;
  video.preload = "auto";
  video.playsInline = true;
  video.muted = true;
  video.setAttribute("aria-label", item.title);
  const caption = document.createElement("p");
  caption.hidden = true;
  const notice = document.createElement("p");
  notice.className = "player-notice";
  notice.setAttribute("role", "status");
  const overlay = document.createElement("div");
  overlay.className = "player-opening";
  const title = document.createElement("h1");
  title.textContent = item.title;
  const message = document.createElement("p");
  message.setAttribute("role", "status");
  const openingActions = document.createElement("div");
  overlay.append(title, message, openingActions);
  // The chrome: the title at the top, then a slim timeline and the buttons at the bottom.
  const bar = document.createElement("div");
  bar.className = "player-chrome";
  const top = document.createElement("div");
  top.className = "player-top";
  const chromeTitle = document.createElement("h2");
  chromeTitle.className = "player-title";
  chromeTitle.textContent = item.title;
  top.append(chromeTitle);
  const bottom = document.createElement("div");
  bottom.className = "player-transport";
  const timeline = document.createElement("div");
  timeline.className = "player-timeline";
  const elapsed = document.createElement("span");
  elapsed.className = "player-time";
  const remaining = document.createElement("span");
  remaining.className = "player-time";
  const progress = document.createElement("div");
  progress.className = "player-progress";
  progress.tabIndex = 0;
  progress.setAttribute("role", "slider");
  progress.setAttribute("aria-label", copy().position);
  progress.setAttribute("aria-valuemin", "0");
  progress.setAttribute("aria-valuemax", "100");
  const track = document.createElement("div");
  track.className = "player-progress-track";
  const fill = document.createElement("div");
  fill.className = "player-progress-fill";
  const ghost = document.createElement("div");
  ghost.className = "player-progress-ghost";
  const head = document.createElement("div");
  head.className = "player-progress-head";
  const thumb = document.createElement("span");
  thumb.className = "player-progress-thumb";
  const scrubLabel = document.createElement("span");
  scrubLabel.className = "player-scrub";
  const scrubTime = document.createElement("span");
  const scrubDelta = document.createElement("span");
  scrubDelta.className = "player-scrub-delta";
  scrubLabel.append(scrubTime, scrubDelta);
  head.append(thumb, scrubLabel);
  // The preview paints above the played fill so a jump back stays visible.
  track.append(fill, ghost);
  progress.append(track, head);
  timeline.append(elapsed, progress, remaining);
  const row = document.createElement("div");
  row.className = "player-buttons";
  bottom.append(row, timeline);
  bar.append(top, bottom);
  bar.hidden = true;
  // The chrome paints under the captions and notices, so its scrims never dim them.
  element.append(video, bar, caption, notice, overlay);

  const opening = new FocusList([]);
  followFocus(openingActions, () => opening);
  const leaving = () => app.stack.dismiss(screen);
  const restart = (
    choice?: AudioRetry,
    resume: WatchSample | null | undefined = confirmed
      ? canResume(confirmed)
        ? confirmed
        : undefined
      : item.resume,
  ) => {
    // A player that failed before the TV listed its tracks still passes on what it inherited.
    const known = new Set(assTracks);
    for (const track of native?.tracks ?? [])
      if (isAss(track)) known.add(track.index);
    if (leaving())
      app.stack.push(
        playback(
          app,
          { ...item, resume: resume ?? undefined },
          choice,
          readsText,
          known,
          beforePlay,
        ),
      );
  };
  let phase:
    "opening" | "choose" | "starting" | "resuming" | "ready" | "terminal" =
    "opening";
  let started = false;
  let disposed = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  let seekTarget: number | undefined;
  let soughtToEnd = false;
  let lastProgress = 0;
  let resumeAttempt = 0;
  let startupChoices: readonly AudioTrack[] = [];
  let audio: AudioTrack | null = null;
  let subtitles: SubtitleChoice | null = null;
  let lastSubtitles: SubtitleChoice | null = null;
  let cues: Cue[] = [];
  let cueCount = 0;
  let offset = 0;
  let step = 1;
  const languageNote = unreadable ? copy().languagesUnreadable : "";
  const preferenceNotes: Partial<Record<Channel, string>> = {};
  let audioFallback = "";
  let textNote = "";
  let playbackNote = "";
  let historyNote = "";
  let confirmed: WatchSample | undefined;
  let checkpoint: WatchSample | undefined;
  let resumeIssued = false;
  let resumeApplied = false;
  let viewerSelectedText = false;
  let requestedStartupText: SubtitleChoice | undefined;
  let confirmedText: TrackIntent["subtitles"] =
    defaults.subtitles === "off" ? null : undefined;
  let acceptedMkv: NativeTextTrack | undefined;
  let pendingMkvSave: NativeTextTrack | undefined;
  let captionSuspended = false;
  let unrequestedSeeks = 0;
  let nextRequest: AbortController | undefined;
  let countdown: ReturnType<typeof setTimeout> | undefined;

  /** After a viewer's seek the TV may hide its text: turn it back on once. */
  function reapplyNative() {
    if (subtitles?.kind === "native" && updates.subtitles?.state !== "pending")
      native?.reapply();
  }
  let style = readSubtitleStyle(app.storage, scope);
  let styleNote = "";
  let native: NativeText | undefined;
  let reader: MkvText | undefined;
  const inventory = new AbortController();
  let observedAudio: ReturnType<typeof audioInventory>;
  let observedTextList: TextTrackList | undefined;
  const observedText = new WeakSet<TextTrack>();
  const updates: Partial<Record<Channel, Selection>> = {};
  let panel:
    | {
        name: PanelName;
        screen: Screen;
        refresh: (focus?: boolean) => void;
        detail?: () => void;
      }
    | undefined;

  /** One look for both kinds of text: Sofaly's caption, and the TV's as far as it obeys. */
  function applyStyle() {
    caption.className = `player-caption is-${style.size}${style.background ? "" : " is-bare"}`;
    native?.style({
      size: TV_SIZES[style.size],
      background: style.background ? TV_BACKGROUND : 0,
    });
  }
  applyStyle();

  function changeStyle(change: Partial<SubtitleStyle>) {
    style = { ...style, ...change };
    styleNote = saveSubtitleStyle(app.storage, scope, style)
      ? ""
      : copy().styleNotSaved;
    applyStyle();
    panel?.refresh(true);
  }

  const playPause = action("", togglePause);
  playPause.classList.add("player-toggle");
  playPause.append(transportIcon());
  /** Play/Pause shows what OK does: Pause while playing, Resume while paused. */
  const showPlaying = (playing: boolean) => {
    playPause.setAttribute(
      "aria-label",
      playing ? copy().pause : copy().resume,
    );
    playPause.classList.toggle("is-paused", !playing);
  };
  showPlaying(true);
  const tracksStart = action(copy().names.audio, () => openPanel("audio"));
  tracksStart.classList.add("player-tracks-start");
  const subtitlesButton = action(copy().names.subtitles, () =>
    openPanel("subtitles"),
  );
  // Next episode joins only once a successor is confirmed.
  const nextButton = action(copy().nextHeading, playNextNow);
  // Play/Pause on the left, the track panels on the right edge; the colour keys open the
  // panels at their own index. The subtitle timing lives in the Subtitles panel.
  const transport = new FocusList([playPause, tracksStart, subtitlesButton]);
  followFocus(row, () => transport);
  row.append(...transport.items);
  /** Whether the timeline, rather than a button, holds the chrome's focus. */
  let onTimeline = false;
  progress.addEventListener("focus", () => (onTimeline = true));
  row.addEventListener("focusin", () => (onTimeline = false));
  // Focus moved without the remote (Tab, pointer) is activity too.
  bar.addEventListener("focusin", () => {
    if (!bar.hidden) scheduleHide();
  });
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  /** A jump being prepared: presses move the target, one seek follows when they stop. */
  let scrub:
    | {
        origin: number;
        /** The time asked for, which carries across gaps between seekable ranges. */
        request: number;
        /** The reachable time nearest to `request`: what the preview shows and the seek uses. */
        target: number;
        direction: -1 | 1;
        heldSince: number;
        last: number;
      }
    | undefined;
  let scrubTimer: ReturnType<typeof setTimeout> | undefined;
  // Where the TV reports key releases, a held arrow seeks only once it is let go, however
  // late its first repeat comes; without keyup the idle delay alone decides.
  let keyupSeen = false;
  // The arrow behind the latest press, until that same arrow is released.
  let heldArrow: "left" | "right" | undefined;
  // Playback that ends while a jump is prepared waits for that jump to settle.
  let endedDuringScrub: "natural" | "seek" | undefined;
  // Reprendre pressed while a jump is prepared: playback resumes once the jump lands.
  let resumeAfterScrub = false;
  // A jump that a gap in the reachable ranges snapped back to where it started: the next
  // press the same way from there carries on from the time asked for.
  let gapCarry: { at: number; request: number; direction: -1 | 1 } | undefined;
  const doc = element.ownerDocument;
  const onKeyup = (event: KeyboardEvent) => {
    keyupSeen = true;
    if (toKey(event) === heldArrow) heldArrow = undefined;
  };
  doc.addEventListener("keyup", onKeyup);
  const saveWhenHidden = () => {
    if (doc.hidden) saveOnExit();
  };
  const saveOnExit = () => {
    recordProgress(true);
    if (stopNext()) showEnd();
    if (beforePlay) leaving();
  };
  doc.addEventListener("visibilitychange", saveWhenHidden);
  doc.defaultView?.addEventListener("pagehide", saveOnExit);

  function duration() {
    return Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : null;
  }

  function recordProgress(force = false, ended = false) {
    if (!item.watch || app.account?.scope !== scope || phase !== "ready")
      return;
    if (
      !video.seeking &&
      seekTarget === undefined &&
      Number.isFinite(video.currentTime) &&
      video.currentTime >= 0
    )
      confirmed = { position: video.currentTime, duration: duration() };
    if (!confirmed) return;
    const changed =
      !checkpoint ||
      confirmed.position !== checkpoint.position ||
      confirmed.duration !== checkpoint.duration;
    if (!ended && !changed && !(force && historyNote)) return;
    if (
      !force &&
      checkpoint &&
      confirmed.position - checkpoint.position < SAVE_INTERVAL &&
      canResume(confirmed) === canResume(checkpoint) &&
      isWatched(confirmed) === isWatched(checkpoint)
    )
      return;
    const saved = saveWatchProgress(
      app.storage,
      scope,
      item.watch,
      confirmed,
      ended,
    );
    checkpoint = confirmed;
    if (saved && (ended || isWatched(confirmed))) rememberNext();
    else if (saved && canResume(confirmed) && item.watch.kind === "episode") {
      // Seeking back from the end: finishing again looks the successor up again.
      nextLookedUp = false;
      supersedeNext(item.watch);
    }
    if ((saved && !historyNote) || (!saved && historyNote)) return;
    historyNote = saved ? "" : copy().progressNotSaved;
    updateNotice();
  }

  let nextLookedUp = false;

  function lookupKey(current: EpisodeId) {
    return `${scope}|${watchKey(current)}`;
  }

  /** Invalidates every pending lookup for this episode, in any player. */
  function supersedeNext(current: EpisodeId) {
    const key = lookupKey(current);
    const generation = (nextLookups.get(key) ?? 0) + 1;
    nextLookups.set(key, generation);
    return generation;
  }

  /** Records what fresh series details say follows this episode; uncertainty records nothing. */
  function recordNext(
    current: EpisodeId,
    found: ReturnType<typeof nextEpisode>,
    generation = supersedeNext(current),
  ) {
    if (
      app.account !== active ||
      nextLookups.get(lookupKey(current)) !== generation
    )
      return;
    let saved = false;
    if (found.kind === "none")
      saved = saveNextEpisode(app.storage, scope, current, null);
    else if (found.kind === "next" && found.episode.number !== null)
      saved = saveNextEpisode(app.storage, scope, current, {
        id: found.episode.id,
        season: found.episode.season,
        episode: found.episode.number,
      });
    // Home may already be back on screen without this episode's series.
    if (saved) doc.dispatchEvent(new Event(PERSONAL_CHANGED));
  }

  /**
   * Once an episode is finished, keeps its series in Continue watching on the episode after
   * it. Only fresh series details count; the lookup outlives the player, not the account.
   */
  function rememberNext() {
    const current = item.watch;
    if (nextLookedUp || current?.kind !== "episode") return;
    nextLookedUp = true;
    const generation = supersedeNext(current);
    void app
      .library()
      .seriesDetails(current.seriesId)
      .then((details) =>
        recordNext(
          current,
          nextEpisode(details, current, item.episodeOrigin?.seriesName ?? null),
          generation,
        ),
      )
      .catch((error: unknown) => {
        if (app.account !== active) return;
        if (error instanceof XtreamError && error.kind === "refused")
          app.sessionRefused();
        // A later completion, such as the natural end, may look again.
        else if (nextLookups.get(lookupKey(current)) === generation)
          nextLookedUp = false;
      });
  }
  function showOpening(
    text: string,
    buttons: HTMLButtonElement[],
    index = 0,
    heading = item.title,
  ) {
    overlay.hidden = false;
    title.textContent = heading;
    message.textContent = text;
    opening.items = buttons;
    opening.index = index;
    openingActions.replaceChildren(...buttons);
    if (app.stack.isTop(screen)) opening.focus();
  }

  function showEnd(text = copy().finished) {
    showOpening(
      [text, historyNote].filter(Boolean).join(" "),
      [
        action(copy().watchAgain, () => restart(undefined, null)),
        action(copy().back, leaving),
      ],
      1,
    );
  }

  function fail(text: string, retry = () => restart(), ended = false) {
    if (disposed || phase === "terminal") return;
    if (!ended) recordProgress(true);
    // The extra reading may be what stopped the video: do not start it again unasked.
    // It also counts while it waits for an external file, when only the text on screen tells.
    if (
      phase === "ready" &&
      !ended &&
      (reader?.running || subtitles?.kind === "mkv")
    )
      readsText = false;
    pendingMkvSave = undefined;
    reader?.close("avec la vidéo");
    phase = "terminal";
    clearWatchdog();
    retire("audio");
    retire("subtitles");
    const active = panel;
    if (active) app.stack.dismiss(active.screen);
    video.pause();
    cancelScrub();
    hideChrome();
    caption.hidden = true;
    notice.textContent = "";
    if (ended) {
      showEnd(text);
      return;
    }
    showOpening([text, historyNote].filter(Boolean).join(" "), [
      action(copy().retry, retry),
      action(copy().back, leaving),
    ]);
  }

  function clearWatchdog() {
    clearTimeout(watchdog);
    watchdog = undefined;
  }

  function arm(text: string, retry?: () => void) {
    clearWatchdog();
    watchdog = setTimeout(() => {
      watchdog = undefined;
      fail(text, retry);
    }, MEDIA_TIMEOUT_MS);
  }

  function start() {
    showOpening(copy().opening, [action(copy().cancel, leaving)]);
    arm(audioRetry ? copy().retryNotFound : copy().noAudioSetup, () =>
      restart(audioRetry),
    );
    let url: string;
    try {
      url = streamUrl(account, item.type, item.id, item.extension);
      video.src = url;
    } catch {
      fail(copy().noAddress);
      return;
    }
    if (item.extension.toLowerCase() === "mkv")
      reader = mkvText(url, video, () => offset / 10);
    native = nativeText(video, onNativeTracks, undefined, () => {
      if (panel?.name === "subtitles") panel.detail?.();
    });
    applyStyle();
  }

  /** Shows the chrome, focused on Play/Pause or on the timeline, and restarts its hide delay. */
  function showChrome(focus: "pause" | "timeline" = "pause") {
    bar.hidden = false;
    element.classList.add("player-chrome-open");
    updateClock();
    if (focus === "timeline") {
      onTimeline = true;
      progress.focus({ preventScroll: true });
    } else {
      onTimeline = false;
      transport.index = 0;
      transport.focus();
    }
    scheduleHide();
  }

  function hideChrome() {
    clearTimeout(hideTimer);
    hideTimer = undefined;
    bar.hidden = true;
    element.classList.remove("player-chrome-open");
    if (app.stack.isTop(screen)) video.focus();
  }

  /** While the video plays, the chrome fades out after a pause in the viewer's presses. */
  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hideTimer = undefined;
      if (bar.hidden || disposed || phase !== "ready" || video.paused) return;
      if (!app.stack.isTop(screen)) return;
      if (scrub || seekTarget !== undefined) scheduleHide();
      else hideChrome();
    }, CHROME_HIDE_MS);
  }

  function togglePause() {
    if (!video.paused) {
      resumeAttempt++;
      video.pause();
    } else if (scrub) {
      // A prepared jump lands first: resuming before it would restart an ended video
      // from the beginning.
      resumeAfterScrub = true;
      commitScrub(true);
    } else resumeVideo();
  }

  function resumeVideo() {
    const attempt = ++resumeAttempt;
    wasPlaying = true;
    showPlaying(true);
    // Any resume, even one that waited for a seek or came from a pointer, lets visible
    // controls fade out again: a delay that ran out while paused did not hide them.
    if (!bar.hidden) scheduleHide();
    if (seekTarget === undefined) watchPlayback();
    void video.play().catch((error: unknown) => {
      if (disposed || phase !== "ready" || attempt !== resumeAttempt) return;
      if (
        video.paused &&
        error instanceof DOMException &&
        error.name === "AbortError"
      )
        return;
      fail(copy().resumeFailed);
    });
  }

  /** The length the timeline spans: the duration, or the end of what can be reached. */
  function span() {
    if (Number.isFinite(video.duration) && video.duration > 0)
      return video.duration;
    const ranges = video.seekable;
    return ranges.length ? ranges.end(ranges.length - 1) : 0;
  }

  function updateClock() {
    if (bar.hidden) return;
    const now = video.currentTime;
    // The reachable ranges may change while a jump is prepared: preview what the seek
    // would reach now.
    if (scrub) scrub.target = nearestSeekable(scrub.request) ?? scrub.request;
    const target = scrub?.target ?? seekTarget;
    const shown = target ?? now;
    const total = span();
    const ratio = (time: number) =>
      total > 0 ? Math.min(1, Math.max(0, time / total)) : 0;
    elapsed.textContent = clock(now);
    remaining.textContent = total > 0 ? `−${clock(total - now)}` : "";
    progress.setAttribute(
      "aria-valuenow",
      String(Math.round(ratio(shown) * 100)),
    );
    progress.setAttribute("aria-valuetext", clock(shown));
    fill.style.transform = `scaleX(${ratio(now)})`;
    head.style.transform = `translateX(${ratio(shown) * 100}%)`;
    const moving = target !== undefined;
    progress.classList.toggle("is-scrubbing", moving);
    bar.classList.toggle("is-scrubbing", moving);
    if (!moving) return;
    const from = Math.min(ratio(now), ratio(target));
    const to = Math.max(ratio(now), ratio(target));
    ghost.style.transform = `translateX(${from * 100}%) scaleX(${to - from})`;
    const delta = Math.round(target - (scrub?.origin ?? now));
    scrubTime.textContent = clock(target);
    scrubDelta.textContent =
      delta === 0 ? "" : `${delta > 0 ? "+" : "−"}${clock(Math.abs(delta))}`;
    // Keep the label inside the timeline at both ends, clear of the times beside it.
    const width = progress.clientWidth;
    const half = scrubLabel.offsetWidth / 2;
    const at = ratio(target) * width;
    const shift = Math.min(Math.max(at, half), width - half) - at;
    scrubLabel.style.setProperty("--shift", `${shift}px`);
  }

  /**
   * Moves the pending target by one press. A held key or quick presses move further each
   * time; the seek itself happens once, after the presses stop.
   */
  function nudge(direction: -1 | 1, repeat: boolean) {
    const now = Date.now();
    const ranges = video.seekable;
    if (ranges.length === 0) {
      playbackNote = copy().seekUnavailable;
      updateNotice();
      // A press is still activity: the visible controls stay up.
      if (!bar.hidden) scheduleHide();
      return;
    }
    const origin = scrub?.request ?? seekTarget ?? video.currentTime;
    // Quick presses count as a hold only while the arrow has not been released.
    const held =
      scrub?.direction === direction &&
      (repeat || (heldArrow !== undefined && now - scrub.last < HOLD_GAP_MS));
    if (!scrub) {
      const carried =
        gapCarry?.direction === direction &&
        seekTarget === undefined &&
        Math.abs(video.currentTime - gapCarry.at) < 1e-3
          ? gapCarry.request
          : origin;
      scrub = {
        origin,
        request: carried,
        target: origin,
        direction,
        heldSince: now,
        last: now,
      };
    }
    // A turn the other way starts a fresh hold at the base step.
    else if (!held) scrub.heldSince = now;
    gapCarry = undefined;
    scrub.direction = direction;
    const step = held ? scrubStep(now - scrub.heldSince) : JUMP_SECONDS;
    // Each press starts inside the current outer bounds; the result stays as asked, so
    // the seek can still reach it if the ranges grow before it happens.
    const from = Math.min(
      ranges.end(ranges.length - 1),
      Math.max(ranges.start(0), scrub.request),
    );
    scrub.request = from + direction * step;
    scrub.target = nearestSeekable(scrub.request) ?? scrub.request;
    scrub.last = now;
    heldArrow = direction < 0 ? "left" : "right";
    // A pointer may have moved focus off the timeline: put its ring back.
    if (bar.hidden || doc.activeElement !== progress) showChrome("timeline");
    else scheduleHide();
    updateClock();
    clearTimeout(scrubTimer);
    scrubTimer = setTimeout(commitScrub, SCRUB_IDLE_MS);
  }

  /** Seeks to the pending target, once any seek still in flight has landed. */
  function commitScrub(now = false) {
    clearTimeout(scrubTimer);
    scrubTimer = undefined;
    if (!scrub || disposed) return;
    if (phase !== "ready") {
      cancelScrub();
      return;
    }
    const waiting =
      !now &&
      keyupSeen &&
      heldArrow !== undefined &&
      Date.now() - scrub.last < HOLD_MAX_MS;
    if (waiting || video.seeking || seekTarget !== undefined) {
      scrubTimer = setTimeout(() => commitScrub(now), SCRUB_RETRY_MS);
      return;
    }
    const { origin, request, direction } = scrub;
    scrub = undefined;
    const ended = endedDuringScrub;
    endedDuringScrub = undefined;
    const resume = resumeAfterScrub;
    resumeAfterScrub = false;
    // The reachable ranges may have changed since the presses: resolve the requested time
    // against the current ones.
    const reachable = nearestSeekable(request);
    const target = reachable ?? request;
    // Presses that cancel each other out leave playback where it is, even if the ranges
    // moved meanwhile; the tolerance only absorbs floating-point noise, so a jump clamped
    // at either end still seeks.
    const cancelled = Math.abs(request - origin) < 1e-3;
    if (cancelled || Math.abs(target - origin) < 1e-3) {
      // Only a request inside a gap, ahead in the direction of the last press, carries
      // over: one past the outer ends or behind the start would add to the next jump.
      if (
        !cancelled &&
        reachable !== undefined &&
        insideGap(request) &&
        direction * (request - origin) > 0
      )
        gapCarry = { at: origin, request, direction };
      updateClock();
      if (ended) finished(ended === "natural");
      else if (resume) resumeVideo();
      return;
    }
    // Past the end, only a jump back by more than a second plays on: a target in the last
    // second would end again at once.
    if (ended && target >= video.currentTime - 1) {
      updateClock();
      finished(ended === "natural");
      return;
    }
    if (reachable === undefined) {
      playbackNote = copy().seekUnavailable;
      updateNotice();
      updateClock();
      if (ended) finished(ended === "natural");
      else if (resume) resumeVideo();
      return;
    }
    seekTo(reachable);
    // A seek the player refused has already ended on the error screen.
    if ((ended || resume) && phase === "ready") resumeVideo();
  }

  /** Whether `time` falls between two reachable ranges, not past their outer ends. */
  function insideGap(time: number) {
    const ranges = video.seekable;
    if (ranges.length < 2) return false;
    if (time <= ranges.start(0) || time >= ranges.end(ranges.length - 1))
      return false;
    for (let i = 0; i < ranges.length; i++)
      if (time >= ranges.start(i) && time <= ranges.end(i)) return false;
    return true;
  }

  /** The reachable time closest to `time`, if seeking is possible at all. */
  function nearestSeekable(time: number) {
    const ranges = video.seekable;
    let best: number | undefined;
    for (let i = 0; i < ranges.length; i++) {
      const point = Math.min(ranges.end(i), Math.max(ranges.start(i), time));
      if (best === undefined || Math.abs(point - time) < Math.abs(best - time))
        best = point;
    }
    return best;
  }

  function cancelScrub() {
    clearTimeout(scrubTimer);
    scrubTimer = undefined;
    scrub = undefined;
    resumeAfterScrub = false;
    const ended = endedDuringScrub;
    endedDuringScrub = undefined;
    updateClock();
    if (ended && phase === "ready") finished(ended === "natural");
  }

  /** The confirmed tracks the next episode carries over. */
  function carriedTracks(): TrackIntent {
    return {
      audio:
        audio && audioConfirmed(video, audio)
          ? audioIdentity(audio)
          : undefined,
      // An MKV track Sofaly has not started reading yet is still the viewer's choice.
      subtitles:
        confirmedText !== undefined
          ? confirmedText
          : subtitles
            ? subtitleIdentity(subtitles)
            : wantedSubtitles,
    };
  }

  function finished(natural: boolean) {
    if (phase !== "ready" || disposed) return;
    const tracks = carriedTracks();
    recordProgress(true, true);
    fail(copy().finished, undefined, true);
    if (natural && item.watch?.kind === "episode" && item.episodeOrigin)
      void offerNext(item.watch, item.episodeOrigin, tracks);
  }

  function stopNext() {
    if (!nextRequest) return false;
    nextRequest.abort();
    nextRequest = undefined;
    clearTimeout(countdown);
    countdown = undefined;
    return true;
  }

  async function loadNext(
    current: EpisodeId,
    origin: EpisodeOrigin,
    signal: AbortSignal,
  ) {
    // A newer lookup for this episode, in any player, wins over this reply.
    const generation = nextLookups.get(lookupKey(current)) ?? 0;
    const details = await app.library().seriesDetails(current.seriesId, signal);
    const found = nextEpisode(details, current, origin.seriesName);
    // Only a finished episode keeps a successor for Continue watching.
    if (readWatchEntry(app.storage, scope, current)?.watched)
      recordNext(current, found, generation);
    if (found.kind !== "next") return { kind: found.kind } as const;
    const playable = episodePlayable(found.season, found.episode, origin);
    if (!playable) return { kind: "uncertain" } as const;
    return {
      kind: "next",
      details,
      episode: found.episode,
      playable,
    } as const;
  }
  type NextOffer = Extract<
    Awaited<ReturnType<typeof loadNext>>,
    { kind: "next" }
  >;

  /** Reloads the offered episode; null once it, its sources or its history changed. */
  async function recheckNext(
    current: EpisodeId,
    origin: EpisodeOrigin,
    offered: NextOffer,
    history: WatchEntry | null,
    signal: AbortSignal,
  ) {
    if (signal.aborted || app.account !== active || doc.hidden) return null;
    const fresh = await loadNext(current, origin, signal);
    const { playable } = offered;
    if (
      signal.aborted ||
      app.account !== active ||
      doc.hidden ||
      fresh.kind !== "next" ||
      fresh.episode.id !== offered.episode.id ||
      fresh.episode.number !== offered.episode.number ||
      fresh.episode.season !== offered.episode.season ||
      fresh.episode.title !== offered.episode.title ||
      fresh.playable.extension !== playable.extension ||
      JSON.stringify(fresh.playable.textSources) !==
        JSON.stringify(playable.textSources) ||
      !sameNextHistory(history, nextHistory(app.storage, scope, playable.watch))
    )
      return null;
    return fresh;
  }

  /** Opens the next episode over this player, which goes once `check` confirms it again. */
  function pushNext(
    origin: EpisodeOrigin,
    offered: NextOffer,
    resume: WatchSample | undefined,
    tracks: TrackIntent,
    check: (signal: AbortSignal) => Promise<NextOffer | null>,
    onChanged: () => void,
  ) {
    app.stack.push(
      playback(
        app,
        { ...offered.playable, resume, trackIntent: tracks },
        undefined,
        true,
        undefined,
        async (signal) => {
          const verified = await check(signal);
          if (!verified) {
            if (!signal.aborted && app.stack.contains(screen)) onChanged();
            return null;
          }
          return () => {
            origin.onNextStarted?.(verified.details, verified.episode);
            app.stack.discardCovered(screen);
          };
        },
      ),
    );
  }

  let successor:
    | { current: EpisodeId; origin: EpisodeOrigin; offered: NextOffer }
    | undefined;

  /** Shows Next episode once playback runs, if the series surely has one. */
  async function lookUpNext() {
    const current = item.watch;
    const origin = item.episodeOrigin;
    if (
      current?.kind !== "episode" ||
      !origin ||
      current.season === 0 ||
      current.episode === 0 ||
      successor
    )
      return;
    try {
      const offered = await loadNext(current, origin, inventory.signal);
      if (disposed || offered.kind !== "next" || successor) return;
      successor = { current, origin, offered };
      const focused = transport.current;
      transport.items = [playPause, nextButton, tracksStart, subtitlesButton];
      transport.index = focused ? transport.items.indexOf(focused) : 0;
      // Inserted alone, so a focused button stays attached and keeps its focus.
      row.insertBefore(nextButton, tracksStart);
    } catch (error) {
      if (
        error instanceof XtreamError &&
        error.kind === "refused" &&
        !disposed &&
        app.account === active
      )
        app.sessionRefused();
      // Otherwise, without a confirmed successor the button stays away.
    }
  }

  /** The MKV track whose reading paused while the next episode opened over this one. */
  let suspendedRead: NativeTextTrack | undefined;

  /** Next episode: the end card's default, at once, with the same tracks and checks. */
  function playNextNow() {
    if (!successor || phase !== "ready" || !app.stack.isTop(screen)) return;
    const { current, origin, offered } = successor;
    const history = nextHistory(app.storage, scope, offered.playable.watch);
    if (history === undefined) {
      playbackNote = copy().nextHistoryUnverified;
      updateNotice();
      return;
    }
    const tracks = carriedTracks();
    if (scrub) cancelScrub();
    // Settling the jump may have ended the episode, which hands over to the end card.
    if (phase !== "ready") return;
    // A seek in flight keeps its watchdog: the button waits for it to land.
    if (seekTarget !== undefined) return;
    resumeAttempt++;
    video.pause();
    recordProgress(true);
    // The reading would keep downloading this file while the next one loads.
    if (subtitles?.kind === "mkv" && reader?.running) {
      suspendedRead = subtitles.track;
      reader.close();
    }
    hideChrome();
    pushNext(
      origin,
      offered,
      history ? resumePoint(history) : undefined,
      tracks,
      (signal) => recheckNext(current, origin, offered, history, signal),
      () => {
        playbackNote = copy().nextChanged;
        updateNotice();
      },
    );
  }

  async function offerNext(
    current: EpisodeId,
    origin: EpisodeOrigin,
    tracks: TrackIntent,
  ) {
    if (
      current.season === 0 ||
      current.episode === 0 ||
      doc.hidden ||
      app.account !== active ||
      !app.stack.isTop(screen)
    )
      return;
    const request = new AbortController();
    nextRequest = request;
    const isCurrent = () =>
      nextRequest === request &&
      app.account === active &&
      !doc.hidden &&
      app.stack.isTop(screen);
    const cancel = () => {
      if (stopNext()) showEnd();
    };
    const unavailable = copy().nextUnverified;
    const changed = copy().nextChanged;
    function report(text: string) {
      if (stopNext()) showEnd(text);
    }
    showOpening(copy().nextSearching, [action(copy().cancel, cancel)]);
    try {
      const offered = await loadNext(current, origin, request.signal);
      if (!isCurrent()) return;
      if (offered.kind !== "next") {
        report(offered.kind === "none" ? copy().finished : unavailable);
        return;
      }
      const { playable } = offered;
      const history = nextHistory(app.storage, scope, playable.watch);
      if (history === undefined) {
        report(copy().nextHistoryUnverified);
        return;
      }
      const check = (signal: AbortSignal) =>
        recheckNext(current, origin, offered, history, signal);
      let launching = false;
      async function launch(resume?: WatchSample) {
        if (launching || !isCurrent()) return;
        launching = true;
        clearTimeout(countdown);
        showOpening(copy().nextChecking, [action(copy().cancel, cancel)]);
        try {
          const fresh = await check(request.signal);
          if (!isCurrent()) return;
          if (!fresh) {
            report(changed);
            return;
          }
          cancel();
          pushNext(origin, fresh, resume, tracks, check, () =>
            showEnd(changed),
          );
        } catch (error) {
          if (!isCurrent()) return;
          if (error instanceof XtreamError && error.kind === "refused")
            app.sessionRefused();
          else report(unavailable);
        }
      }
      const heading = copy().nextHeading;
      if (history !== null) {
        const point = resumePoint(history);
        showOpening(
          playable.title,
          [
            ...(point ? [action(copy().resume, () => void launch(point))] : []),
            action(copy().startOver, () => void launch()),
            action(copy().back, cancel),
          ],
          point ? 0 : 1,
          heading,
        );
        return;
      }
      const deadline = Date.now() + NEXT_EPISODE_MS;
      const buttons = [
        action(copy().playNow, () => void launch()),
        action(copy().cancel, cancel),
      ];
      showOpening(playable.title, buttons, 1, heading);
      const tick = () => {
        if (!isCurrent()) {
          cancel();
          return;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          void launch();
          return;
        }
        message.textContent = copy().nextIn(
          playable.title,
          Math.ceil(remaining / 1000),
        );
        countdown = setTimeout(tick, Math.min(remaining, 1000));
      };
      tick();
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof XtreamError && error.kind === "refused")
        app.sessionRefused();
      else report(unavailable);
    }
  }

  function seekTo(target: number) {
    playbackNote = "";
    updateNotice();
    seekTarget = target;
    updateClock();
    arm(copy().seekUnconfirmed, () => {
      restoreVideo();
      seekTo(target);
      resumeAfterRetry();
    });
    try {
      video.currentTime = target;
      renderCaption();
    } catch {
      fail(copy().seekRefused);
    }
  }

  let wasPlaying = false;
  function restoreVideo() {
    phase = "ready";
    seekTarget = undefined;
    overlay.hidden = true;
    showChrome();
    returnToTv();
  }

  function resumeAfterRetry() {
    if (phase === "ready" && wasPlaying) resumeVideo();
  }

  function watchPlayback() {
    arm(copy().stalled, () => {
      restoreVideo();
      resumeAfterRetry();
    });
  }

  function renderCaption(refreshCues = false) {
    if (subtitles?.kind === "embedded") {
      const count = subtitles.track.cues?.length ?? 0;
      if (refreshCues || count !== cueCount) {
        cueCount = count;
        cues = embeddedCues(subtitles.track);
      }
    }
    const text =
      phase === "ready" &&
      subtitles &&
      !captionSuspended &&
      !video.seeking &&
      seekTarget === undefined
        ? cueAt(cues, video.currentTime, offset)
        : "";
    if (caption.textContent !== text) caption.textContent = text;
    caption.hidden = text.length === 0;
  }

  function draw() {
    frame = undefined;
    if (disposed) return;
    renderCaption();
    if (!video.paused && phase === "ready") frame = requestAnimationFrame(draw);
  }

  function retire(channel: Channel) {
    const previous = updates[channel];
    if (!previous) return;
    previous.controller.abort();
    clearTimeout(previous.timer);
    delete updates[channel];
  }

  function selectionMessage(channel: Channel) {
    const selection = updates[channel];
    if (!selection) return "";
    if (selection.state === "pending")
      return copy().confirming(selection.label);
    if (selection.reason)
      return copy().because(selection.label, selection.reason);
    return selection.state === "timeout"
      ? copy().timedOut(selection.label)
      : copy().refused(selection.label);
  }

  function updateNotice() {
    const messages = [
      playbackNote,
      historyNote,
      languageNote,
      audio && audioConfirmed(video, audio) ? audioFallback : "",
      textNote,
    ];
    for (const channel of ["audio", "subtitles"] as const) {
      const preferenceNote = preferenceNotes[channel];
      if (preferenceNote && panel?.name !== channel)
        messages.push(preferenceNote);
      if (
        !updates[channel] ||
        updates[channel].quiet ||
        panel?.name === channel
      )
        continue;
      const name = copy().names[channel];
      messages.push(`${name} · ${selectionMessage(channel)}`);
      if (updates[channel]?.state !== "pending")
        messages.push(copy().openToRetry(name));
    }
    notice.textContent = messages.filter(Boolean).join(" ");
  }

  function rememberChoice(channel: Channel, intent: TrackIntent) {
    if (!item.watch || app.account !== active) return;
    if (saveTrackIntent(app.storage, scope, item.watch, intent))
      delete preferenceNotes[channel];
    else preferenceNotes[channel] = copy().trackNotSaved(copy().names[channel]);
  }

  function begin(
    channel: Channel,
    label: string,
    retry: () => void,
    run: (signal: AbortSignal, confirm: () => void, reject: () => void) => void,
    reason?: string,
  ) {
    retire(channel);
    const controller = new AbortController();
    const changed = (focus = false) => {
      if (channel === "audio" && phase === "starting") showStartStatus();
      if (panel?.name === channel) panel.refresh(focus);
      updateNotice();
    };
    const settle = (outcome: "confirmed" | "timeout" | "rejected") => {
      if (controller.signal.aborted) return;
      controller.abort();
      clearTimeout(selection.timer);
      if (outcome === "confirmed") delete updates[channel];
      else {
        selection.state = outcome;
        if (reason)
          selection.timer = setTimeout(() => {
            selection.quiet = true;
            updateNotice();
          }, REASON_MS);
      }
      changed(outcome !== "confirmed");
    };
    const selection: Selection = {
      label,
      controller,
      state: "pending",
      retry,
      reason,
      timer: setTimeout(() => settle("timeout"), TRACK_TIMEOUT_MS),
    };
    updates[channel] = selection;
    changed();
    run(
      controller.signal,
      () => settle("confirmed"),
      () => settle("rejected"),
    );
  }

  function showStartStatus() {
    const selection = updates.audio;
    if (!selection) return;
    showOpening(
      selectionMessage("audio"),
      selection.state === "pending"
        ? [action(copy().cancel, leaving)]
        : [action(copy().retry, selection.retry), action(copy().back, leaving)],
    );
  }

  function selectAudio(
    track: AudioTrack,
    preplay = false,
    explicit = !preplay,
  ) {
    if (preplay) phase = "starting";
    const label = trackLabel(track, audioTracks(video).indexOf(track));
    begin(
      "audio",
      label,
      () => {
        if (preplay) {
          // A fresh media element cannot acknowledge an expired request from the old player.
          restart({ identity: audioIdentity(track), explicit });
        } else selectAudio(track, false, explicit);
      },
      (signal, confirm, reject) => {
        try {
          if (!requestAudio(video, track)) {
            reject();
            return;
          }
        } catch {
          reject();
          return;
        }
        // Check the platform's reported state, not just the value requested by the UI.
        const poll = setInterval(() => {
          if (!audioConfirmed(video, track)) return;
          audio = track;
          if (!preplay) audioFallback = "";
          if (explicit)
            rememberChoice("audio", { audio: audioIdentity(track) });
          confirm();
          if (preplay) startVideo();
        }, 50);
        signal.addEventListener("abort", () => clearInterval(poll), {
          once: true,
        });
      },
    );
  }

  function chooseAudio(reason: string, choices: readonly AudioTrack[]) {
    let index = 0;
    if (phase === "choose") {
      index =
        opening.index === startupChoices.length
          ? choices.length
          : Math.max(0, choices.indexOf(startupChoices[opening.index]));
    }
    phase = "choose";
    startupChoices = choices;
    const labels = distinctLabels(choices.map(trackLabel));
    showOpening(
      choices.length ? copy().chooseAudio(reason) : reason,
      [
        ...choices.map((track, i) =>
          action(labels[i], () => selectAudio(track, true, true)),
        ),
        action(copy().back, leaving),
      ],
      index,
    );
  }

  function refreshAudio() {
    if (panel?.name === "audio" || panel?.name === "subtitles") panel.refresh();
    updateNotice();
  }

  function establishAudio() {
    if (disposed) return;
    const listing = audioInventory(video);
    if (listing !== observedAudio) {
      observedAudio = listing;
      const onInventory = () => {
        establishAudio();
        refreshAudio();
      };
      for (const event of ["addtrack", "removetrack"])
        listing?.addEventListener?.(event, onInventory, {
          signal: inventory.signal,
        });
      listing?.addEventListener?.("change", refreshAudio, {
        signal: inventory.signal,
      });
    }
    if ((phase !== "opening" && phase !== "choose") || video.readyState < 1)
      return;
    const openingAudio = phase === "opening";
    const listed = audioTracks(video);
    if (audioRetry) {
      const { identity, explicit } = audioRetry;
      const matches = listed.filter(
        ({ language, label, kind }) =>
          language === identity.language &&
          label === identity.label &&
          kind === identity.kind,
      );
      if (openingAudio && matches.length === 0) return;
      clearWatchdog();
      if (openingAudio && matches.length === 1)
        selectAudio(matches[0], true, explicit);
      else
        chooseAudio(
          matches.length === 0
            ? copy().retryUnavailable
            : matches.length === 1
              ? copy().retryAvailable
              : copy().retryMultiple,
          matches,
        );
      return;
    }
    const preferred =
      openingAudio &&
      wantedAudio &&
      matchingTrack(listed, wantedAudio, audioIdentity);
    if (preferred) {
      clearWatchdog();
      selectAudio(preferred, true);
      return;
    }
    const decision = preferredAudio(listed, defaults.audio);
    if (decision.kind === "unknown" || !openingAudio) return;
    clearWatchdog();
    if (decision.fallback)
      audioFallback = copy().audioFallback(
        languageName(defaults.audio),
        trackLabel(decision.track, 0),
      );
    selectAudio(decision.track, true);
  }

  function resumeFailed() {
    phase = "terminal";
    clearWatchdog();
    showOpening(
      copy().resumeImpossible,
      [
        action(copy().startOver, () => restart(undefined, null)),
        action(copy().back, leaving),
      ],
      1,
    );
  }

  function prepareResume() {
    const point = item.resume;
    if (phase !== "resuming" || resumeIssued || !point || video.readyState < 1)
      return;
    const current = duration();
    if (point.duration !== null && current === null) return;
    if (
      !canResume({ position: point.position, duration: current }) ||
      (point.duration !== null &&
        current !== null &&
        Math.abs(point.duration - current) > 0.5)
    ) {
      resumeFailed();
      return;
    }
    if (nearestSeekable(point.position) !== point.position) return;
    resumeIssued = true;
    try {
      video.currentTime = point.position;
    } catch {
      resumeFailed();
    }
  }

  function startVideo() {
    if (item.resume && !resumeApplied) {
      phase = "resuming";
      showOpening(copy().resuming, [action(copy().cancel, leaving)]);
      clearWatchdog();
      watchdog = setTimeout(resumeFailed, MEDIA_TIMEOUT_MS);
      prepareResume();
      return;
    }
    if (beforePlay) {
      phase = "starting";
      clearWatchdog();
      showOpening(copy().nextChecking, [action(copy().cancel, leaving)]);
      void beforePlay(inventory.signal)
        .then((commit) => {
          if (disposed || phase !== "starting" || !app.stack.isTop(screen))
            return;
          if (!commit || doc.hidden || app.account !== active) leaving();
          else playVideo(commit);
        })
        .catch((error: unknown) => {
          if (disposed || phase !== "starting" || !app.stack.isTop(screen))
            return;
          if (error instanceof XtreamError && error.kind === "refused")
            app.sessionRefused();
          else fail(copy().nextUnverified);
        });
      return;
    }
    playVideo();
  }

  function playVideo(commit?: () => void) {
    phase = "starting";
    video.muted = false;
    showOpening(copy().starting, [action(copy().cancel, leaving)]);
    arm(copy().notStarted);
    chooseStartupText();
    void video
      .play()
      .then(() => {
        if (disposed || phase !== "starting") return;
        if (
          commit &&
          (doc.hidden || app.account !== active || !app.stack.isTop(screen))
        ) {
          leaving();
          return;
        }
        clearWatchdog();
        phase = "ready";
        beforePlay = undefined;
        commit?.();
        recordProgress(true);
        overlay.hidden = true;
        if (app.stack.isTop(screen)) video.focus();
        updateClock();
        watchPlayback();
        updateNotice();
        if (frame === undefined) draw();
        returnToTv();
        void lookUpNext();
      })
      .catch(() =>
        fail(copy().playerNotStarted, () => {
          phase = "starting";
          startVideo();
        }),
      );
  }

  function subtitleChoices(includeUnready = false): SubtitleChoice[] {
    const external =
      item.textSources.status === "listed" ? item.textSources.eligible : [];
    const web = embeddedTracks(video);
    return [
      ...web
        .filter((track) => includeUnready || embeddedCues(track).length > 0)
        .map((track): SubtitleChoice => ({ kind: "embedded", track })),
      ...external.map((source): SubtitleChoice => ({
        kind: "external",
        source,
      })),
      ...(web.length === 0 ? (native?.tracks ?? []) : []).map(
        (track): SubtitleChoice => ({ kind: "native", track }),
      ),
    ];
  }

  function chooseTitleText() {
    const wanted = wantedSubtitles;
    if (wanted === undefined) return false;
    if (wanted === null) {
      confirmedText = null;
      return true;
    }
    const carried = matchingTrack(
      subtitleChoices(true),
      wanted,
      subtitleIdentity,
    );
    if (
      !carried ||
      (carried.kind === "embedded" && !embeddedCues(carried.track).length)
    )
      return false;
    if (
      !sameSubtitle(carried, subtitles) &&
      (!requestedStartupText || !sameSubtitle(carried, requestedStartupText))
    ) {
      requestedStartupText = carried;
      selectText(carried);
    }
    return true;
  }

  function chooseStartupText() {
    if (!chooseTitleText()) chooseDefaultText();
  }

  function chooseDefaultText() {
    if (defaults.subtitles === "off") return;
    const matching = subtitleChoices().filter(
      (choice) => subtitleLanguage(choice) === defaults.subtitles,
    );
    // Adjustable text first: web-exposed embedded, then external, then TV-drawn native.
    const tiers = (["embedded", "external", "native"] as const).map((kind) =>
      matching.filter((choice) => choice.kind === kind),
    );
    const preferred = tiers.find((tier) => tier.length > 0) ?? [];
    if (preferred.length === 1) {
      selectText(preferred[0]);
    } else {
      const name = languageName(defaults.subtitles);
      const listed =
        item.textSources.status === "listed" ? item.textSources : null;
      const embedded = embeddedTracks(video);
      const announced = native?.status.startsWith("pistes")
        ? native.tracks
        : [];
      const complete =
        ((embedded.length > 0 &&
          embedded.every(
            (track) =>
              languageOf(track.language) && embeddedCues(track).length > 0,
          )) ||
          (embedded.length === 0 &&
            announced.length > 0 &&
            announced.every((track) => languageOf(track.language)))) &&
        !!listed?.eligible.every((source) => languageOf(source.language));
      textNote =
        preferred.length > 1
          ? copy().subtitlesMultiple(name)
          : listed && listed.ineligible > 0
            ? copy().subtitlesNoFile(name)
            : listed && complete
              ? copy().subtitlesUnavailable(name)
              : copy().subtitlesUnknown(name);
      updateNotice();
    }
  }

  function onTextReady() {
    if (disposed) return;
    if (video.textTracks !== observedTextList) {
      observedTextList = video.textTracks;
      observedTextList?.addEventListener?.("addtrack", onTextReady, {
        signal: inventory.signal,
      });
    }
    const tracks = embeddedTracks(video);
    for (const track of tracks) {
      if (observedText.has(track)) continue;
      observedText.add(track);
      track.addEventListener?.(
        "cuechange",
        () => {
          if (subtitles?.kind === "embedded" && subtitles.track === track)
            renderCaption(true);
          onTextReady();
        },
        { signal: inventory.signal },
      );
    }
    if (
      (phase === "ready" || phase === "starting") &&
      !viewerSelectedText &&
      !chooseTitleText() &&
      !subtitles
    ) {
      if (wantedSubtitles !== undefined) {
        if (!updates.subtitles) chooseDefaultText();
      } else if (defaults.subtitles !== "off") {
        const matches = tracks.filter(
          (track) =>
            languageOf(track.language) === defaults.subtitles &&
            embeddedCues(track).length > 0,
        );
        if (matches.length === 1)
          selectText({ kind: "embedded", track: matches[0] });
      }
    }
    if (panel?.name === "subtitles") panel.refresh();
  }

  function onNativeTracks() {
    if (disposed) return;
    if (
      (phase === "ready" || phase === "starting") &&
      !viewerSelectedText &&
      !chooseTitleText() &&
      !subtitles &&
      !updates.subtitles
    )
      chooseDefaultText();
    if (panel?.name === "subtitles") panel.refresh();
  }

  function chooseText(choice: SubtitleChoice | null) {
    viewerSelectedText = true;
    readsText = true;
    if (
      subtitles?.kind === "mkv" &&
      reader?.running &&
      sameSubtitle(choice, subtitles)
    ) {
      // Reselecting the current track must not restart its inspection.
      retire("subtitles");
      pendingMkvSave = subtitles.track;
      if (acceptedMkv === subtitles.track) confirmMkv(subtitles);
      panel?.refresh();
      updateNotice();
    } else selectText(choice, true);
  }

  /**
   * Whether this embedded track is, or may still turn out to be, text that Sofaly reads in the
   * file and draws itself. Images and other formats are for the TV.
   */
  function mayRead(track: NativeTextTrack) {
    return (
      !!reader &&
      !!native &&
      maybeReadable(track) &&
      reader.reads(native.tracks, track.index) !== false
    );
  }

  /** Whether this track is ASS or SSA for certain: the TV must then never draw it. */
  function isAss(track: NativeTextTrack) {
    return (
      mayRead(track) &&
      (/(?:ass|ssa)$/.test(track.format ?? "") ||
        assTracks.has(track.index) ||
        !!reader?.isAss(native?.tracks ?? [], track.index))
    );
  }

  /**
   * Examines the file, then reads the track if it is one for Sofaly. The TV's text stays off from
   * the start: on the C5, text already drawn stayed on screen after a confirmed request to turn
   * it off, until the next jump, and every line it drew appeared twice.
   */
  function readText(track: NativeTextTrack) {
    if (!reader || !native) return;
    acceptedMkv = undefined;
    reader.open(
      native.tracks,
      track.index,
      () => {
        if (panel?.name === "subtitles") panel.detail?.();
      },
      (failed) => {
        if (failed) readsText = false;
        if (panel?.name === "subtitles") panel.detail?.();
        returnToTv();
      },
      () => {
        if (subtitles?.kind === "mkv" && subtitles.track === track)
          confirmMkv(subtitles);
      },
    );
  }

  function confirmMkv(choice: Extract<SubtitleChoice, { kind: "mkv" }>) {
    acceptedMkv = choice.track;
    confirmedText = subtitleIdentity(choice);
    if (pendingMkvSave === choice.track) {
      pendingMkvSave = undefined;
      const previousNote = preferenceNotes.subtitles;
      rememberChoice("subtitles", { subtitles: confirmedText });
      if (preferenceNotes.subtitles !== previousNote) {
        if (panel?.name === "subtitles") panel.refresh();
        updateNotice();
      }
    }
  }

  /**
   * Gives the TV a track that Sofaly does not read, or no longer reads. ASS or SSA stays with
   * Sofaly even once the reading has stopped, with the lines already read.
   */
  function returnToTv() {
    if (
      disposed ||
      phase !== "ready" ||
      reader?.running ||
      subtitles?.kind !== "mkv"
    )
      return;
    // A change in progress may replace this track; otherwise the TV takes over right after.
    if (updates.subtitles?.state === "pending") {
      setTimeout(returnToTv, 500);
      return;
    }
    const { track } = subtitles;
    const explicit = pendingMkvSave === track;
    // Nothing was read: if the TV refuses as well, no text is active.
    if (readsText) subtitles = null;
    selectText({ kind: "native", track }, explicit);
  }

  function tellStopped(choice: SubtitleChoice) {
    // The file may not have said its format yet; the TV sometimes has.
    const plain =
      choice.kind === "native" &&
      (reader?.reads(native?.tracks ?? [], choice.track.index) ??
        isPlainText(choice.track));
    begin(
      "subtitles",
      subtitleLabel(choice, 0),
      () => chooseText(choice),
      (_signal, _confirm, reject) => reject(),
      choice.kind !== "native"
        ? copy().stoppedRead
        : plain
          ? copy().stoppedToTvText
          : copy().stoppedToTv,
    );
  }

  function selectText(wanted: SubtitleChoice | null, explicit = false) {
    pendingMkvSave = undefined;
    // Who draws an embedded track depends on its format and on whether Sofaly may read it.
    const choice: SubtitleChoice | null =
      wanted?.kind === "native" || wanted?.kind === "mkv"
        ? {
            kind:
              isAss(wanted.track) || (readsText && mayRead(wanted.track))
                ? "mkv"
                : "native",
            track: wanted.track,
          }
        : wanted;
    textNote = "";
    const label = choice ? subtitleLabel(choice, 0) : copy().subtitlesOff;
    begin(
      "subtitles",
      label,
      () => selectText(choice, explicit),
      (signal, confirm, reject) => {
        let committed = false;
        const use = (ready: Cue[]) => {
          if (signal.aborted) return;
          const unchanged = sameSubtitle(choice, subtitles);
          if (choice && !sameSubtitle(choice, lastSubtitles)) offset = 0;
          if (choice) lastSubtitles = choice;
          subtitles = choice;
          if (choice?.kind === "mkv") {
            if (!unchanged) confirmedText = undefined;
            if (readsText) {
              if (explicit) pendingMkvSave = choice.track;
              readText(choice.track);
            } else reader?.close();
          } else {
            reader?.close();
            confirmedText = choice ? subtitleIdentity(choice) : null;
            if (explicit)
              rememberChoice("subtitles", { subtitles: confirmedText });
          }
          cues = ready;
          cueCount =
            choice?.kind === "embedded" ? (choice.track.cues?.length ?? 0) : 0;
          captionSuspended = false;
          renderCaption();
          committed = true;
          confirm();
          if (panel && !isChannel(panel.name)) panel.refresh();
          if (
            !readsText &&
            (choice?.kind === "native" || choice?.kind === "mkv") &&
            mayRead(choice.track)
          )
            tellStopped(choice);
        };
        let touchedNative = false;
        // An unconfirmed native step must not outlive its request: match the TV to the UI.
        signal.addEventListener("abort", () => {
          if (committed) return;
          if (captionSuspended) {
            captionSuspended = false;
            renderCaption();
          }
          if (touchedNative)
            native?.select(
              subtitles?.kind === "native" ? subtitles.track : null,
              () => {},
            );
        });
        const answered = (next: () => void) => (ok: boolean) => {
          if (signal.aborted) return;
          if (ok) next();
          else reject();
        };
        // The TV draws native text itself: hide it right before another layer appears.
        const afterNative = (next: () => void) => {
          if (native?.shown) {
            touchedNative = true;
            native.select(null, answered(next));
          } else next();
        };
        if (choice?.kind === "native") {
          if (!native) reject();
          else {
            touchedNative = true;
            // Only one layer: stop drawing page cues before the TV may draw its own.
            captionSuspended = true;
            renderCaption();
            native.select(
              choice.track,
              answered(() => use([])),
            );
          }
        } else if (choice?.kind === "external") {
          // Never two requests at once besides the video: the reading waits for this file.
          const held =
            subtitles?.kind === "mkv" && reader?.running
              ? subtitles.track
              : undefined;
          reader?.close();
          signal.addEventListener("abort", () => {
            if (held && !committed && !disposed && phase === "ready")
              readText(held);
          });
          void readSidecar(choice.source, signal).then((ready) => {
            if (signal.aborted) return;
            if (ready.length === 0) reject();
            else afterNative(() => use(ready));
          }, reject);
        } else {
          const ready =
            choice?.kind === "embedded"
              ? embeddedCues(choice.track)
              : choice && reader
                ? reader.cues
                : [];
          if (choice?.kind === "embedded" && ready.length === 0) reject();
          else afterNative(() => use(ready));
        }
      },
    );
  }

  /**
   * Opens a panel. A setting opened `from` Subtitles goes back there on Back, and Subtitles
   * reopened `from` a setting starts on its entry; the round trip carries the failure the
   * viewer already `dismissed` there, so it does not take over again.
   */
  function openPanel(name: PanelName, from?: PanelName, dismissed?: Selection) {
    if (panel || phase !== "ready") return;
    if (!from) styleNote = "";
    const layer = document.createElement("section");
    layer.className = "player-panel-layer";
    const content = document.createElement("div");
    content.className = "player-panel";
    const heading = document.createElement("h2");
    heading.textContent = copy().names[name];
    const info = document.createElement("p");
    info.setAttribute("role", "status");
    const buttons = document.createElement("div");
    buttons.className = "player-panel-list";
    const diagnostic = document.createElement("small");
    diagnostic.className = "player-diagnostic";
    diagnostic.hidden = name !== "subtitles";
    // Counter-only updates touch this line alone, so focused buttons are never rebuilt.
    const nativeFields = (tracks: readonly NativeTextTrack[]) => {
      const names = [...new Set(tracks.flatMap((track) => track.fields ?? []))];
      const others = Math.max(
        0,
        ...tracks.map((track) => track.otherFields ?? 0),
      );
      return `${names.join(",") || "aucun"}${others ? ` +${others} autres` : ""}`;
    };
    const renderDiagnostic = () => {
      const nativeLanguages = native?.tracks.length
        ? ` [${native.tracks.map((track) => `${safeTag(track.language)}${track.format ? `/${track.format}` : ""}`).join(", ")}] champs ${nativeFields(native.tracks)}`
        : "";
      diagnostic.textContent = `${trackDiagnostic(video, item.textSources)} · conteneur ${/^[a-z0-9]{1,5}$/.test(item.extension) ? item.extension : "?"} · natif ${native?.status ?? "inactif"}${nativeLanguages}${native?.detail ? ` · ${native.detail}` : ""}${reader?.detail ? ` · texte MKV ${reader.detail}` : ""} · sauts non demandés ${unrequestedSeeks}`;
    };
    content.append(heading, info, diagnostic, buttons);
    layer.append(content);
    const list = new FocusList([]);
    list.scroller = buttons;
    type TrackOption =
      | AudioTrack
      | TextTrack
      | NativeTextTrack
      | TextSource
      | "off"
      | "preferred"
      | "native-retry"
      | "retry"
      | SubtitleSetting
      | "background"
      | SubtitleSize
      | "back";
    const trackOptions = new WeakMap<HTMLElement, TrackOption>();
    const trackOption = (button: HTMLButtonElement, key: TrackOption) => {
      trackOptions.set(button, key);
      return button;
    };
    followFocus(buttons, () => list);
    const leave = () => app.stack.dismiss(layerScreen);
    const goBack = () => {
      leave();
      if (!isChannel(name) && from === "subtitles")
        openPanel("subtitles", name, errorDismissed);
    };
    let first = true;
    let adjustment = false;
    let errorDismissed = dismissed;
    const hideError = () => {
      if (isChannel(name)) errorDismissed = updates[name];
      list.items = [];
      list.index = 0;
      refresh(true);
    };

    const withValue = (button: HTMLButtonElement, text: string) => {
      if (!text) return button;
      const value = document.createElement("span");
      value.className = "player-panel-value";
      value.textContent = text;
      button.append(value);
      return button;
    };
    /** An entry of Subtitles showing its value, which opens its own panel on OK. */
    const setting = (key: SubtitleSetting, value: string) =>
      withValue(
        trackOption(
          action(copy().names[key], () => {
            leave();
            openPanel(key, "subtitles", errorDismissed);
          }),
          key,
        ),
        value,
      );

    function adjust(delta: number) {
      if (!subtitles) return false;
      const next = Math.max(-50, Math.min(50, offset + delta));
      if (next === offset) return false;
      offset = next;
      renderCaption();
      refresh(true);
      return true;
    }

    function refresh(forceFocus = false) {
      if (!app.stack.isTop(layerScreen)) return;
      const selection = isChannel(name) ? updates[name] : undefined;
      const troublesome =
        selection &&
        selection.state !== "pending" &&
        selection !== errorDismissed;
      const clock = `${offset > 0 ? "+" : ""}${(offset / 10).toFixed(1).replace(".", copy().decimal)} s`;
      const next: HTMLButtonElement[] = [];
      const previousOption =
        first && from && !isChannel(from)
          ? from
          : list.current && trackOptions.get(list.current);
      let activeIndex = -1;
      adjustment = false;
      if (name === "subtitles") renderDiagnostic();
      if (troublesome) {
        info.textContent = selectionMessage(name as Channel);
        next.push(
          trackOption(action(copy().retry, selection.retry), "retry"),
          action(copy().back, hideError),
        );
      } else if (name === "audio") {
        const confirmed = audio && audioConfirmed(video, audio) ? audio : null;
        info.textContent = [
          selectionMessage(name) ||
            (confirmed ? audioFallback : copy().audioUnconfirmed),
          preferenceNotes.audio,
        ]
          .filter(Boolean)
          .join(" ");
        const tracks = audioTracks(video);
        const labels = distinctLabels(tracks.map(trackLabel));
        next.push(
          ...tracks.map((track, i) => {
            const button = trackOption(
              action(labels[i], () => selectAudio(track)),
              track,
            );
            const selected = confirmed === track;
            button.setAttribute("aria-pressed", String(selected));
            if (selected) activeIndex = i;
            return button;
          }),
        );
      } else if (name === "subtitles") {
        const choices = subtitleChoices().map((choice) =>
          subtitles?.kind === "mkv" && sameSubtitle(choice, subtitles)
            ? subtitles
            : choice,
        );
        const labels = distinctLabels(choices.map(subtitleLabel));
        info.textContent =
          [
            selectionMessage(name) || textNote,
            styleNote,
            preferenceNotes.subtitles,
          ]
            .filter(Boolean)
            .join(" ") ||
          (subtitles ? subtitleLabel(subtitles, 0) : copy().subtitlesOff);
        const off = trackOption(
          action(copy().turnOff, () => chooseText(null)),
          "off",
        );
        off.setAttribute("aria-pressed", String(subtitles === null));
        if (!subtitles) activeIndex = 0;
        next.push(
          off,
          ...choices.map((choice, i) => {
            const button = trackOption(
              action(labels[i], () => chooseText(choice)),
              choice.kind === "external" ? choice.source : choice.track,
            );
            const selected = sameSubtitle(subtitles, choice);
            button.setAttribute("aria-pressed", String(selected));
            if (selected) activeIndex = i + 1;
            return button;
          }),
        );
        if (textNote && defaults.subtitles !== "off")
          next.push(
            trackOption(
              action(copy().retryPreferred, () => {
                viewerSelectedText = false;
                readsText = true;
                chooseDefaultText();
              }),
              "preferred",
            ),
          );
        if (native?.canRetry)
          next.push(
            trackOption(
              action(copy().retryTv, () => {
                native?.retry();
                refresh(true);
              }),
              "native-retry",
            ),
          );
        // The timing and the look of the text live here, after the tracks they apply to.
        const background = trackOption(
          action(copy().background, () =>
            changeStyle({ background: !style.background }),
          ),
          "background",
        );
        background.setAttribute("role", "switch");
        background.setAttribute("aria-checked", String(style.background));
        next.push(
          setting(
            "timing",
            subtitles && subtitles.kind !== "native" ? clock : "",
          ),
          setting("size", copy().sizes[style.size]),
          withValue(background, style.background ? copy().on : copy().off),
        );
      } else if (name === "size") {
        info.textContent = [
          subtitles?.kind === "native" ? copy().tvSizes : "",
          styleNote,
        ]
          .filter(Boolean)
          .join(" ");
        for (const size of Object.keys(SUBTITLE_SIZES) as SubtitleSize[]) {
          const button = trackOption(
            action(copy().sizes[size], () => changeStyle({ size })),
            size,
          );
          button.setAttribute("aria-pressed", String(size === style.size));
          if (size === style.size) activeIndex = next.length;
          next.push(button);
        }
      } else if (subtitles?.kind === "native") {
        info.textContent = copy().timingNative;
      } else if (subtitles) {
        adjustment = true;
        activeIndex = 1;
        info.textContent = copy().timingInfo(clock);
        next.push(
          action(copy().step(`0${copy().decimal}${step}`), () => {
            step = step === 1 ? 5 : 1;
            refresh(true);
          }),
          action(copy().adjustHint, () => {}),
          action(copy().reset, () => {
            adjust(-offset);
          }),
        );
      } else {
        info.textContent = copy().timingNeedsText;
      }
      if (next.length === 0 && name === "audio") {
        info.textContent = copy().noAudio;
        next.push(action(copy().retry, () => refresh(true)));
      }
      if (!troublesome && !adjustment) {
        const back = action(copy().back, goBack);
        next.push(isChannel(name) ? trackOption(back, "back") : back);
      }
      const restore =
        first || forceFocus || buttons.contains(document.activeElement);
      const keptIndex =
        previousOption === undefined
          ? -1
          : next.findIndex(
              (button) => trackOptions.get(button) === previousOption,
            );
      list.items = next;
      if (troublesome && (first || forceFocus)) list.index = 0;
      else if (keptIndex >= 0) list.index = keptIndex;
      else if (first || (!troublesome && previousOption !== undefined))
        list.index = Math.max(0, activeIndex);
      first = false;
      buttons.replaceChildren(...next);
      if (restore) list.focus();
    }

    const layerScreen: Screen = {
      element: layer,
      overlay: true,
      show: () => refresh(true),
      handleKey(key) {
        if (key === "up" || key === "down")
          return list.move(key === "up" ? -1 : 1);
        if (key === "left" || key === "right")
          return (
            adjustment &&
            list.index === 1 &&
            adjust(key === "left" ? -step : step)
          );
        if (key === "back" && !isChannel(name) && from === "subtitles") {
          goBack();
          return true;
        }
        if (key === "back" && isChannel(name)) {
          const selection = updates[name];
          if (
            selection &&
            selection.state !== "pending" &&
            selection !== errorDismissed
          ) {
            hideError();
            return true;
          }
        }
        return false;
      },
      dispose() {
        panel = undefined;
        element.classList.remove("player-panel-open");
        updateNotice();
      },
    };
    panel = {
      name,
      screen: layerScreen,
      refresh,
      detail: () => {
        if (app.stack.isTop(layerScreen)) renderDiagnostic();
      },
    };
    element.classList.add("player-panel-open");
    app.stack.push(layerScreen);
    updateNotice();
  }

  const screen: Screen = {
    element,
    show() {
      if (suspendedRead) {
        const track = suspendedRead;
        suspendedRead = undefined;
        if (
          phase === "ready" &&
          subtitles?.kind === "mkv" &&
          subtitles.track === track &&
          readsText
        )
          readText(track);
      }
      if (!started) {
        started = true;
        start();
      } else if (phase !== "ready") opening.focus();
      else if (bar.hidden) video.focus();
      else {
        if (onTimeline) progress.focus({ preventScroll: true });
        else transport.focus();
        scheduleHide();
      }
    },
    handleKey(key, repeat = false) {
      if (phase !== "ready") {
        if (key === "back" && stopNext()) {
          showEnd();
          return true;
        }
        if (key === "up" || key === "down")
          return opening.move(key === "up" ? -1 : 1);
        return false;
      }
      if (key === "red" || key === "green" || key === "yellow") {
        showChrome();
        const name =
          key === "red" ? "audio" : key === "green" ? "subtitles" : "timing";
        // Timing belongs to Subtitles: closing it leaves focus on that button.
        transport.index = transport.items.indexOf(
          key === "red" ? tracksStart : subtitlesButton,
        );
        openPanel(name);
        return true;
      }
      if (key === "left" || key === "right") {
        // On the bare video or the timeline, Left/Right move through the video.
        if (bar.hidden || onTimeline) {
          nudge(key === "left" ? -1 : 1, repeat);
          return true;
        }
        scheduleHide();
        return transport.move(key === "left" ? -1 : 1);
      }
      if (bar.hidden) {
        if (key !== "ok" && key !== "blue") return false;
        showChrome();
        return true;
      }
      // A pointer may have moved focus off the chrome: OK brings Play/Pause back without
      // acting, as on the bare video.
      if (key === "ok" && !bar.contains(doc.activeElement)) {
        showChrome();
        return true;
      }
      scheduleHide();
      if (key === "down" && !onTimeline) {
        progress.focus({ preventScroll: true });
        return true;
      }
      if (key === "up" && onTimeline) {
        transport.focus();
        return true;
      }
      if (key === "ok" && onTimeline) {
        if (scrub) commitScrub(true);
        else togglePause();
        return true;
      }
      if (key === "back") {
        // A pending target is cancelled first; the next Back hides the chrome.
        if (scrub) cancelScrub();
        else hideChrome();
        return true;
      }
      return false;
    },
    dispose() {
      recordProgress(true);
      disposed = true;
      stopNext();
      clearWatchdog();
      clearTimeout(hideTimer);
      clearTimeout(scrubTimer);
      doc.removeEventListener("keyup", onKeyup);
      doc.removeEventListener("visibilitychange", saveWhenHidden);
      doc.defaultView?.removeEventListener("pagehide", saveOnExit);
      inventory.abort();
      reader?.close();
      native?.dispose();
      if (frame !== undefined) cancelAnimationFrame(frame);
      retire("audio");
      retire("subtitles");
      video.pause();
      video.removeAttribute("src");
      video.load();
    },
  };

  for (const event of ["loadedmetadata", "loadeddata", "canplay"]) {
    video.addEventListener(event, establishAudio);
    video.addEventListener(event, onTextReady);
    video.addEventListener(event, prepareResume);
  }
  video.addEventListener("timeupdate", () => {
    if (
      phase === "ready" &&
      !video.paused &&
      !video.seeking &&
      seekTarget === undefined &&
      video.currentTime > lastProgress
    ) {
      watchPlayback();
      recordProgress();
    }
    lastProgress = video.currentTime;
    updateClock();
    renderCaption();
  });
  // Paused, no timeupdate comes: a corrected duration or a longer reachable range must still show.
  for (const event of ["durationchange", "progress"])
    video.addEventListener(event, () => {
      updateClock();
      prepareResume();
    });
  video.addEventListener("seeked", () => {
    if (phase === "resuming" && resumeIssued && !video.seeking && item.resume) {
      const current = video.currentTime;
      if (
        !Number.isFinite(current) ||
        Math.abs(current - item.resume.position) > 2
      ) {
        resumeFailed();
        return;
      }
      resumeApplied = true;
      startVideo();
      return;
    }
    if (phase !== "ready") return;
    // An older event delivered while a newer jump is still seeking must not consume that jump.
    if (video.seeking) {
      unrequestedSeeks++;
      if (panel?.name === "subtitles") panel.detail?.();
      return;
    }
    // Only the viewer's own jumps re-enable TV text; the TV also reports seeks of its own.
    const requested = seekTarget !== undefined;
    const end = duration();
    soughtToEnd = end !== null && video.currentTime >= end - 0.05;
    if (!requested) {
      unrequestedSeeks++;
      if (panel?.name === "subtitles") panel.detail?.();
    }
    clearWatchdog();
    seekTarget = undefined;
    recordProgress(true);
    lastProgress = video.currentTime;
    if (!video.paused) watchPlayback();
    updateClock();
    renderCaption();
    if (requested) reapplyNative();
  });
  video.addEventListener("waiting", () => {
    if (phase !== "ready" || seekTarget !== undefined || video.paused) return;
    if (watchdog === undefined) watchPlayback();
  });
  video.addEventListener("playing", () => {
    if (phase === "ready" && seekTarget === undefined) watchPlayback();
    wasPlaying = true;
    showPlaying(true);
    if (frame === undefined) draw();
  });
  video.addEventListener("pause", () => {
    if (phase === "ready" && video.paused) {
      recordProgress(true);
      wasPlaying = false;
      showPlaying(false);
      if (seekTarget === undefined) clearWatchdog();
    }
    renderCaption();
  });
  video.addEventListener("error", () => {
    if (phase === "resuming") {
      resumeFailed();
      return;
    }
    fail(
      video.error?.code === 3 || video.error?.code === 4
        ? copy().unsupported
        : copy().inaccessible,
    );
  });
  video.addEventListener("ended", () => {
    const natural = !soughtToEnd && seekTarget === undefined && !video.seeking;
    // A jump prepared as playback ends decides, once it settles, between playing on
    // from an earlier time and the end screen.
    if (scrub) {
      endedDuringScrub = natural ? "natural" : "seek";
      return;
    }
    finished(natural);
  });

  return screen;
}
