import {
  streamUrl,
  type Ref,
  type TextSource,
  type TextSources,
} from "../api/catalog";
import {
  audioConfirmed,
  audioInventory,
  audioTracks,
  cueAt,
  embeddedCues,
  embeddedTracks,
  isMainAudio,
  languageOf,
  preferredAudio,
  readSidecar,
  requestAudio,
  safeTag,
  TRACK_TIMEOUT_MS,
  trackDiagnostic,
  type AudioTrack,
  type Cue,
  type SubtitleChoice,
} from "../player/tracks";
import { mkvText, type MkvText } from "../player/mkv-text";
import {
  maybeAss,
  nativeText,
  type NativeText,
  type NativeTextTrack,
} from "../player/native-text";
import { LANGUAGES, readLanguages } from "../store/languages";
import type { App } from "./app";
import { action, FocusList, followFocus, type Screen } from "./stack";

interface Playable {
  title: string;
  type: "movie" | "series";
  id: Ref;
  extension: string;
  textSources: TextSources;
}

type Channel = "audio" | "subtitles";
type PanelName = Channel | "timing";
type AudioIdentity = Pick<AudioTrack, "language" | "label" | "kind">;
type Selection = {
  label: string;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
  state: "pending" | "timeout" | "rejected";
  retry: () => void;
  /** Explains a failure more precisely; the picture is then cleared after a while. */
  reason?: string;
  quiet?: boolean;
  /**
   * Only for a change Sofaly makes by itself between the TV's drawing and its own: the failure
   * announced before it, if any, which is announced again afterwards.
   */
  earlier?: Selection | null;
};

const NAMES = { audio: "Audio", subtitles: "Sous-titres", timing: "Décalage" };
const MEDIA_TIMEOUT_MS = 10_000;
const REASON_MS = 10_000;

function trackLabel(
  track: { language: string; label?: string },
  index: number,
) {
  const code = languageOf(track.language);
  const language =
    code && (LANGUAGES[code as keyof typeof LANGUAGES] ?? code.toUpperCase());
  const label = track.label?.trim();
  if (!label) return language || `Piste ${index + 1} (langue inconnue)`;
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
      : `${label} · piste ${i + 1}`,
  );
}

function subtitleLanguage(choice: SubtitleChoice) {
  return languageOf(
    choice.kind === "external" ? choice.source.language : choice.track.language,
  );
}

function subtitleLabel(choice: SubtitleChoice, index: number) {
  return choice.kind === "embedded"
    ? `${trackLabel(choice.track, index)} · intégré`
    : choice.kind === "external"
      ? `${trackLabel(choice.source, index)} · fichier externe`
      : `${trackLabel(choice.track, choice.track.index)} · intégré (${choice.kind === "native" ? "TV" : "Sofaly"})`;
}

/** The TV's track number, whether the TV or Sofaly draws it. */
function tvIndex(choice: SubtitleChoice | null) {
  return choice?.kind === "native" || choice?.kind === "mkv"
    ? choice.track.index
    : undefined;
}

function sameSubtitle(a: SubtitleChoice | null, b: SubtitleChoice | null) {
  if (a?.kind === "embedded" && b?.kind === "embedded")
    return a.track === b.track;
  if (tvIndex(a) !== undefined) return tvIndex(a) === tvIndex(b);
  if (a?.kind === "external" && b?.kind === "external")
    return a.source === b.source;
  return a === null && b === null;
}

export function playback(
  app: App,
  item: Playable,
  audioRetry?: AudioIdentity,
  /** Whether Sofaly may read embedded text itself without being asked again. */
  readsText = true,
): Screen {
  if (!app.account) throw new Error("No configured account");
  const { account, scope } = app.account;
  const { value: defaults, unreadable } = readLanguages(app.storage, scope);
  const element = document.createElement("section");
  element.className = "screen player";
  const video = document.createElement("video");
  video.tabIndex = -1;
  video.preload = "auto";
  video.playsInline = true;
  video.muted = true;
  video.setAttribute("aria-label", item.title);
  const caption = document.createElement("p");
  caption.className = "player-caption";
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
  const bar = document.createElement("div");
  bar.className = "player-transport";
  const position = document.createElement("p");
  position.className = "caption";
  const row = document.createElement("div");
  bar.append(position, row);
  bar.hidden = true;
  element.append(video, caption, notice, bar, overlay);

  const opening = new FocusList([]);
  followFocus(openingActions, () => opening);
  const leaving = () => app.stack.dismiss(screen);
  const restart = (choice?: AudioIdentity) => {
    if (leaving()) app.stack.push(playback(app, item, choice, readsText));
  };
  let phase: "opening" | "choose" | "starting" | "ready" | "terminal" =
    "opening";
  let started = false;
  let disposed = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  let seekTarget: number | undefined;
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
  const languageNote = unreadable ? "Préférences de langue illisibles." : "";
  let audioFallback = "";
  let textNote = "";
  let playbackNote = "";
  let viewerSelectedText = false;
  let captionSuspended = false;
  let unrequestedSeeks = 0;

  /** After a viewer's seek the TV may hide its text: turn it back on once. */
  function reapplyNative() {
    if (subtitles?.kind === "native" && updates.subtitles?.state !== "pending")
      native?.reapply();
  }
  let native: NativeText | undefined;
  let reader: MkvText | undefined;
  /** The TV's track that Sofaly reads, as long as the reader runs. */
  let reading: NativeTextTrack | undefined;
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

  const playPause = action("Pause", togglePause);
  const transport = new FocusList(
    [
      action("−10 s", () => jump(-10)),
      playPause,
      action("+10 s", () => jump(10)),
      action(NAMES.audio, () => openPanel("audio")),
      action(NAMES.subtitles, () => openPanel("subtitles")),
      action(NAMES.timing, () => openPanel("timing")),
    ],
    1,
  );
  followFocus(row, () => transport);
  row.append(...transport.items);

  function showOpening(text: string, buttons: HTMLButtonElement[], index = 0) {
    overlay.hidden = false;
    message.textContent = text;
    opening.items = buttons;
    opening.index = index;
    openingActions.replaceChildren(...buttons);
    if (app.stack.isTop(screen)) opening.focus();
  }

  function fail(text: string, retry = () => restart(), ended = false) {
    if (disposed || phase === "terminal") return;
    // The extra reading may be what stopped the video: do not start it again unasked.
    // It also counts while it waits for an external file, when only the text on screen tells.
    if (
      phase === "ready" &&
      !ended &&
      (reader?.running || subtitles?.kind === "mkv")
    )
      readsText = false;
    reader?.close("avec la vidéo");
    phase = "terminal";
    clearWatchdog();
    retire("audio");
    retire("subtitles");
    const active = panel;
    if (active) app.stack.dismiss(active.screen);
    video.pause();
    bar.hidden = true;
    caption.hidden = true;
    notice.textContent = "";
    showOpening(
      text,
      [
        action(ended ? "Revoir" : "Réessayer", retry),
        action("Retour", leaving),
      ],
      ended ? 1 : 0,
    );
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
    showOpening("Ouverture de la vidéo…", [action("Annuler", leaving)]);
    arm(
      audioRetry
        ? "La piste à réessayer n’a pas été trouvée."
        : "Le lecteur n’a pas pu établir les pistes audio. Le format ou le codec peut ne pas être pris en charge.",
      () => restart(audioRetry),
    );
    let url: string;
    try {
      url = streamUrl(account, item.type, item.id, item.extension);
      video.src = url;
    } catch {
      fail("L’adresse de lecture ne peut pas être établie.");
      return;
    }
    if (item.extension.toLowerCase() === "mkv")
      reader = mkvText(url, video, () => offset / 10);
    native = nativeText(video, onNativeTracks, undefined, () => {
      if (panel?.name === "subtitles") panel.detail?.();
    });
  }

  function showTransport() {
    bar.hidden = false;
    transport.index = 1;
    transport.focus();
  }

  function togglePause() {
    if (!video.paused) {
      resumeAttempt++;
      video.pause();
    } else resumeVideo();
  }

  function resumeVideo() {
    const attempt = ++resumeAttempt;
    wasPlaying = true;
    playPause.textContent = "Pause";
    if (seekTarget === undefined) watchPlayback();
    void video.play().catch((error: unknown) => {
      if (disposed || phase !== "ready" || attempt !== resumeAttempt) return;
      if (
        video.paused &&
        error instanceof DOMException &&
        error.name === "AbortError"
      )
        return;
      fail("La reprise de la vidéo a échoué.");
    });
  }

  function updateClock() {
    const seconds = Math.floor(seekTarget ?? video.currentTime);
    const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    position.textContent =
      seekTarget === undefined ? time : `Saut vers ${time}…`;
  }

  function jump(delta: number) {
    if (video.seeking || seekTarget !== undefined) return;
    const ranges = video.seekable;
    const now = video.currentTime;
    for (let i = 0; i < ranges.length; i++) {
      const start = ranges.start(i);
      const end = ranges.end(i);
      if (now < start || now > end) continue;
      const target = Math.min(end, Math.max(start, now + delta));
      if (target === now) return;
      seekTo(target);
      return;
    }
    playbackNote = "Le saut n’est pas disponible pour cette vidéo.";
    updateNotice();
  }

  function seekTo(target: number) {
    playbackNote = "";
    updateNotice();
    seekTarget = target;
    updateClock();
    arm("Le saut n’est pas confirmé.", () => {
      restoreVideo();
      seekTo(target);
      resumeAfterRetry();
    });
    try {
      video.currentTime = target;
      renderCaption();
    } catch {
      fail("Le saut a été refusé par le lecteur.");
    }
  }

  let wasPlaying = false;
  function restoreVideo() {
    phase = "ready";
    seekTarget = undefined;
    overlay.hidden = true;
    showTransport();
    if (!readsText) returnToTv();
  }

  function resumeAfterRetry() {
    if (phase === "ready" && wasPlaying) resumeVideo();
  }

  function watchPlayback() {
    arm("La lecture ne progresse plus.", () => {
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
      return `${selection.label} : confirmation en cours…`;
    if (selection.reason) return `${selection.label} : ${selection.reason}`;
    return `${selection.label} : ${selection.state === "timeout" ? "changement non confirmé après 5 s" : "changement impossible"}.`;
  }

  function updateNotice() {
    const messages = [
      playbackNote,
      languageNote,
      audio && audioConfirmed(video, audio) ? audioFallback : "",
      textNote,
    ];
    for (const channel of ["audio", "subtitles"] as const) {
      if (
        !updates[channel] ||
        updates[channel].quiet ||
        panel?.name === channel
      )
        continue;
      messages.push(`${NAMES[channel]} — ${selectionMessage(channel)}`);
      if (updates[channel]?.state !== "pending")
        messages.push(`Ouvrez ${NAMES[channel]} pour Réessayer ou Retour.`);
    }
    notice.textContent = messages.filter(Boolean).join(" ");
  }

  function begin(
    channel: Channel,
    label: string,
    retry: () => void,
    run: (signal: AbortSignal, confirm: () => void, reject: () => void) => void,
    { reason, earlier }: Pick<Selection, "reason" | "earlier"> = {},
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
      if (outcome === "confirmed") {
        if (earlier) updates[channel] = earlier;
        else delete updates[channel];
      } else {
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
      earlier,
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
        ? [action("Annuler", leaving)]
        : [action("Réessayer", selection.retry), action("Retour", leaving)],
    );
  }

  function selectAudio(track: AudioTrack, preplay = false) {
    if (preplay) phase = "starting";
    const label = trackLabel(track, audioTracks(video).indexOf(track));
    begin(
      "audio",
      label,
      () => {
        if (preplay) {
          // A fresh media element cannot acknowledge an expired request from the old player.
          const { language, label, kind } = track;
          restart({ language, label, kind });
        } else selectAudio(track);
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
      choices.length
        ? `${reason} Choisissez la piste audio pour cette lecture.`
        : reason,
      [
        ...choices.map((track, i) =>
          action(labels[i], () => selectAudio(track, true)),
        ),
        action("Retour", leaving),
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
      const matches = listed.filter(
        ({ language, label, kind }) =>
          language === audioRetry.language &&
          label === audioRetry.label &&
          kind === audioRetry.kind,
      );
      if (openingAudio && matches.length === 0) return;
      clearWatchdog();
      if (openingAudio && matches.length === 1) selectAudio(matches[0], true);
      else
        chooseAudio(
          matches.length === 0
            ? "La piste à réessayer n’est pas disponible."
            : matches.length === 1
              ? "La piste à réessayer est disponible."
              : "Plusieurs pistes correspondent à celle à réessayer.",
          matches,
        );
      return;
    }
    const decision = preferredAudio(listed, defaults.audio);
    if (decision.kind === "unknown") {
      if (!openingAudio)
        chooseAudio("Aucune piste audio lisible n’est disponible.", []);
      return;
    }
    clearWatchdog();
    if (decision.kind === "select") {
      const preferred = LANGUAGES[defaults.audio];
      if (!openingAudio) {
        chooseAudio(
          decision.fallback
            ? `${preferred} indisponible.`
            : `${preferred} est maintenant disponible.`,
          [
            decision.track,
            ...listed.filter(
              (track) => track !== decision.track && isMainAudio(track),
            ),
          ],
        );
        return;
      }
      if (decision.fallback)
        audioFallback = `${preferred} indisponible au démarrage : ${trackLabel(decision.track, 0)} a été choisie.`;
      selectAudio(decision.track, true);
    } else {
      const reason =
        decision.reason === "unknown"
          ? `${LANGUAGES[defaults.audio]} : disponibilité inconnue.`
          : decision.reason === "multiple"
            ? `Plusieurs pistes correspondent à ${LANGUAGES[defaults.audio]}.`
            : `${LANGUAGES[defaults.audio]} indisponible.`;
      chooseAudio(reason, decision.choices);
    }
  }

  function startVideo() {
    video.muted = false;
    showOpening("Démarrage de la vidéo…", [action("Annuler", leaving)]);
    arm("La vidéo n’a pas démarré.");
    chooseDefaultText();
    void video
      .play()
      .then(() => {
        if (disposed || phase !== "starting") return;
        clearWatchdog();
        phase = "ready";
        overlay.hidden = true;
        if (app.stack.isTop(screen)) video.focus();
        updateClock();
        watchPlayback();
        updateNotice();
        if (frame === undefined) draw();
      })
      .catch(() =>
        fail("Le lecteur n’a pas démarré la vidéo.", () => {
          phase = "starting";
          startVideo();
        }),
      );
  }

  function subtitleChoices(): SubtitleChoice[] {
    const external =
      item.textSources.status === "listed" ? item.textSources.eligible : [];
    const web = embeddedTracks(video);
    return [
      ...web
        .filter((track) => embeddedCues(track).length > 0)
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
      const name = LANGUAGES[defaults.subtitles];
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
          ? `Plusieurs sous-titres correspondent à ${name}. Choisissez une piste.`
          : listed && listed.ineligible > 0
            ? `Sous-titres ${name} : aucun fichier utilisable confirmé.`
            : listed && complete
              ? `Sous-titres ${name} indisponibles.`
              : `Sous-titres ${name} : disponibilité inconnue.`;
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
      defaults.subtitles !== "off" &&
      !viewerSelectedText &&
      !subtitles
    ) {
      const matches = tracks.filter(
        (track) =>
          languageOf(track.language) === defaults.subtitles &&
          embeddedCues(track).length > 0,
      );
      if (matches.length === 1)
        selectText({ kind: "embedded", track: matches[0] });
    }
    if (panel?.name === "subtitles") panel.refresh();
  }

  function onNativeTracks() {
    if (disposed) return;
    if (
      (phase === "ready" || phase === "starting") &&
      !viewerSelectedText &&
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
      // Already read by Sofaly: only drop another change, unanswered or failed.
      retire("subtitles");
      panel?.refresh();
      updateNotice();
    } else selectText(choice);
  }

  /**
   * The TV draws only some lines of ASS and SSA tracks. Once it shows an embedded track,
   * Sofaly checks the file and, for these formats only, reads the lines and draws them instead.
   */
  function readText(track: NativeTextTrack) {
    if (!reader || !native || !maybeAss(track)) return;
    if (!readsText) {
      tellTvOnly(track);
      return;
    }
    reading = track;
    reader.open(
      native.tracks,
      track.index,
      () => {
        if (panel?.name === "subtitles") panel.detail?.();
        // When lines are missing, the TV draws until the reading has caught up.
        if (reader?.late && subtitles?.kind === "mkv")
          exchange({ kind: "native", track: subtitles.track });
        else if (reader?.ready && subtitles?.kind === "native")
          exchange({ kind: "mkv", track: subtitles.track });
      },
      (failed) => {
        if (panel?.name === "subtitles") panel.detail?.();
        if (!failed) return;
        readsText = false;
        returnToTv();
      },
    );
  }

  /** Changes who draws the current track, without a request from the viewer. */
  function exchange(choice: SubtitleChoice) {
    const last = updates.subtitles;
    if (
      phase !== "ready" ||
      last?.state === "pending" ||
      // The viewer is reading a failure: its buttons stay in place until the panel is closed.
      (last && panel?.name === "subtitles") ||
      // The TV refused the last exchange: it is not asked again until the viewer acts.
      last?.earlier !== undefined
    )
      return;
    selectText(choice, last ?? null);
  }

  /** Reading has stopped: the TV draws the track again and the viewer is told. */
  function returnToTv() {
    if (disposed || phase !== "ready" || reader?.running) return;
    if (subtitles?.kind === "mkv") {
      // A change in progress may replace this track; otherwise the TV takes over right after.
      if (updates.subtitles?.state === "pending") setTimeout(returnToTv, 500);
      else selectText({ kind: "native", track: subtitles.track });
    } else if (subtitles?.kind === "native" && !updates.subtitles)
      tellTvOnly(subtitles.track);
  }

  function tellTvOnly(track: NativeTextTrack) {
    const choice: SubtitleChoice = { kind: "native", track };
    begin(
      "subtitles",
      subtitleLabel(choice, 0),
      () => chooseText(choice),
      (_signal, _confirm, reject) => reject(),
      {
        reason:
          "lecture par Sofaly arrêtée. L’affichage est rendu à la TV, qui peut omettre des répliques.",
      },
    );
  }

  function selectText(
    wanted: SubtitleChoice | null,
    earlier?: Selection | null,
  ) {
    // Sofaly can only draw a track it is reading; otherwise start again from the TV.
    const choice: SubtitleChoice | null =
      wanted?.kind === "mkv" && !reader?.ready
        ? { kind: "native", track: wanted.track }
        : wanted;
    textNote = "";
    const label = choice ? subtitleLabel(choice, 0) : "Sous-titres désactivés";
    begin(
      "subtitles",
      label,
      () => selectText(choice),
      (signal, confirm, reject) => {
        let committed = false;
        const use = (ready: Cue[]) => {
          if (signal.aborted) return;
          const usable =
            choice?.kind === "mkv"
              ? reader?.running
              : !choice || choice.kind === "native" || ready.length > 0;
          if (!usable) {
            reject();
            return;
          }
          const readOn =
            choice?.kind === "native" &&
            choice.track === reading &&
            reader?.running;
          if (choice?.kind !== "mkv" && !readOn) reader?.close();
          if (choice && !sameSubtitle(choice, lastSubtitles)) offset = 0;
          if (choice) lastSubtitles = choice;
          subtitles = choice;
          cues = ready;
          cueCount =
            choice?.kind === "embedded" ? (choice.track.cues?.length ?? 0) : 0;
          captionSuspended = false;
          renderCaption();
          committed = true;
          confirm();
          if (panel?.name === "timing") panel.refresh();
          if (choice?.kind === "native" && !readOn) readText(choice.track);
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
          const held = reader?.running ? reading : undefined;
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
      { earlier },
    );
  }

  function openPanel(name: PanelName) {
    if (panel || phase !== "ready") return;
    const layer = document.createElement("section");
    layer.className = "player-panel-layer";
    const content = document.createElement("div");
    content.className = "player-panel";
    const heading = document.createElement("h2");
    heading.textContent = NAMES[name];
    const info = document.createElement("p");
    info.setAttribute("role", "status");
    const buttons = document.createElement("div");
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
    type TrackOption =
      | AudioTrack
      | TextTrack
      | NativeTextTrack
      | TextSource
      | "off"
      | "preferred"
      | "native-retry"
      | "retry"
      | "back";
    const trackOptions = new WeakMap<HTMLElement, TrackOption>();
    const trackOption = (button: HTMLButtonElement, key: TrackOption) => {
      trackOptions.set(button, key);
      return button;
    };
    followFocus(buttons, () => list);
    const leave = () => app.stack.dismiss(layerScreen);
    let first = true;
    let adjustment = false;
    let errorDismissed: Selection | undefined;
    const hideError = () => {
      if (name !== "timing") errorDismissed = updates[name];
      list.items = [];
      list.index = 0;
      refresh(true);
    };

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
      const selection = name === "timing" ? undefined : updates[name];
      const troublesome =
        selection &&
        selection.state !== "pending" &&
        selection !== errorDismissed;
      const clock = `${offset > 0 ? "+" : ""}${(offset / 10).toFixed(1).replace(".", ",")} s`;
      const next: HTMLButtonElement[] = [];
      const previousOption = list.current && trackOptions.get(list.current);
      let activeIndex = -1;
      adjustment = false;
      if (name === "subtitles") renderDiagnostic();
      if (troublesome) {
        info.textContent = selectionMessage(name as Channel);
        next.push(
          trackOption(action("Réessayer", selection.retry), "retry"),
          action("Retour", hideError),
        );
      } else if (name === "audio") {
        const confirmed = audio && audioConfirmed(video, audio) ? audio : null;
        info.textContent =
          selectionMessage(name) ||
          (confirmed ? audioFallback : "Piste active non confirmée.");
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
          selectionMessage(name) ||
          textNote ||
          (subtitles ? subtitleLabel(subtitles, 0) : "Sous-titres désactivés");
        const off = trackOption(
          action("Désactiver", () => chooseText(null)),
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
              action("Réessayer la langue préférée", () => {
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
              action("Réessayer les pistes TV", () => {
                native?.retry();
                refresh(true);
              }),
              "native-retry",
            ),
          );
      } else if (subtitles?.kind === "native") {
        info.textContent =
          "Le décalage n’est pas disponible pour les sous-titres intégrés affichés par la TV.";
      } else if (subtitles) {
        adjustment = true;
        activeIndex = 1;
        info.textContent = `Décalage : ${clock} · Gauche : trop tard · Droite : trop tôt`;
        next.push(
          action(`Pas : ${step === 1 ? "0,1" : "0,5"} s`, () => {
            step = step === 1 ? 5 : 1;
            refresh(true);
          }),
          action("Ajuster avec Gauche / Droite", () => {}),
          action("Remettre à zéro", () => {
            adjust(-offset);
          }),
        );
      } else {
        info.textContent =
          "Activez un sous-titre lisible pour ajuster son décalage.";
      }
      if (next.length === 0 && name === "audio") {
        info.textContent = "Aucune piste audio lisible n’est disponible.";
        next.push(action("Réessayer", () => refresh(true)));
      }
      if (!troublesome && !adjustment) {
        const back = action("Retour", leave);
        next.push(name === "timing" ? back : trackOption(back, "back"));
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
        if (key === "back" && name !== "timing") {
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
      if (!started) {
        started = true;
        start();
      } else if (phase !== "ready") opening.focus();
      else if (bar.hidden) video.focus();
      else transport.focus();
    },
    handleKey(key) {
      if (phase !== "ready") {
        if (key === "up" || key === "down")
          return opening.move(key === "up" ? -1 : 1);
        return false;
      }
      if (key === "red" || key === "green" || key === "yellow") {
        showTransport();
        const name =
          key === "red" ? "audio" : key === "green" ? "subtitles" : "timing";
        transport.index = key === "red" ? 3 : key === "green" ? 4 : 5;
        openPanel(name);
        return true;
      }
      if (bar.hidden && (key === "ok" || key === "blue")) {
        showTransport();
        return true;
      }
      if (bar.hidden) return false;
      if (key === "left" || key === "right")
        return transport.move(key === "left" ? -1 : 1);
      if (key === "back") {
        bar.hidden = true;
        video.focus();
        return true;
      }
      return false;
    },
    dispose() {
      disposed = true;
      clearWatchdog();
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
  }
  video.addEventListener("timeupdate", () => {
    if (
      phase === "ready" &&
      !video.paused &&
      !video.seeking &&
      seekTarget === undefined &&
      video.currentTime > lastProgress
    )
      watchPlayback();
    lastProgress = video.currentTime;
    updateClock();
    renderCaption();
  });
  video.addEventListener("seeked", () => {
    if (phase !== "ready") return;
    // An older event delivered while a newer jump is still seeking must not consume that jump.
    if (video.seeking) {
      unrequestedSeeks++;
      if (panel?.name === "subtitles") panel.detail?.();
      return;
    }
    // Only the viewer's own jumps re-enable TV text; the TV also reports seeks of its own.
    const requested = seekTarget !== undefined;
    if (!requested) {
      unrequestedSeeks++;
      if (panel?.name === "subtitles") panel.detail?.();
    }
    clearWatchdog();
    seekTarget = undefined;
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
    playPause.textContent = "Pause";
    if (frame === undefined) draw();
  });
  video.addEventListener("pause", () => {
    if (phase === "ready" && video.paused) {
      wasPlaying = false;
      playPause.textContent = "Reprendre";
      if (seekTarget === undefined) clearWatchdog();
    }
    renderCaption();
  });
  video.addEventListener("error", () => {
    fail(
      video.error?.code === 3 || video.error?.code === 4
        ? "Le lecteur ne reconnaît pas le fichier ou son codec."
        : "La vidéo n’est pas accessible.",
    );
  });
  video.addEventListener("ended", () =>
    fail("Lecture terminée.", () => restart(), true),
  );

  return screen;
}
