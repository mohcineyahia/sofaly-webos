import { streamUrl, type Ref, type TextSources } from "../api/catalog";
import {
  audioConfirmed,
  audioTracks,
  cueAt,
  embeddedCues,
  embeddedTracks,
  languageOf,
  preferredAudio,
  readSidecar,
  requestAudio,
  TRACK_TIMEOUT_MS,
  type AudioTrack,
  type Cue,
  type SubtitleChoice,
} from "../player/tracks";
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
};

const NAMES = { audio: "Audio", subtitles: "Sous-titres", timing: "Décalage" };
const MEDIA_TIMEOUT_MS = 10_000;

function trackLabel(
  track: { language: string; label?: string },
  index: number,
) {
  const code = languageOf(track.language);
  return (
    track.label ||
    (code &&
      (LANGUAGES[code as keyof typeof LANGUAGES] ?? code.toUpperCase())) ||
    `Piste ${index + 1} (langue inconnue)`
  );
}

function subtitleLanguage(choice: SubtitleChoice) {
  return languageOf(
    choice.kind === "embedded" ? choice.track.language : choice.source.language,
  );
}

function subtitleLabel(choice: SubtitleChoice, index: number) {
  return choice.kind === "embedded"
    ? `${trackLabel(choice.track, index)} · intégré`
    : `${trackLabel(choice.source, index)} · fichier externe`;
}

function sameSubtitle(a: SubtitleChoice | null, b: SubtitleChoice | null) {
  if (a?.kind === "embedded" && b?.kind === "embedded")
    return a.track === b.track;
  if (a?.kind === "external" && b?.kind === "external")
    return a.source === b.source;
  return a === null && b === null;
}

export function playback(
  app: App,
  item: Playable,
  audioRetry?: AudioIdentity,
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
    if (leaving()) app.stack.push(playback(app, item, choice));
  };
  let phase: "opening" | "choose" | "starting" | "ready" | "terminal" =
    "opening";
  let started = false;
  let disposed = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  let seekTarget: number | undefined;
  let lastProgress = 0;
  let audio: AudioTrack | null = null;
  let subtitles: SubtitleChoice | null = null;
  let lastSubtitles: SubtitleChoice | null = null;
  let cues: Cue[] = [];
  let cueCount = 0;
  let offset = 0;
  let step = 1;
  let audioNote = unreadable ? "Préférences de langue illisibles." : "";
  let textNote = "";
  let playbackNote = "";
  const updates: Partial<Record<Channel, Selection>> = {};
  let panel:
    | { name: PanelName; screen: Screen; refresh: (focus?: boolean) => void }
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
    phase = "terminal";
    clearTimeout(watchdog);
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

  function arm(text: string, retry?: () => void) {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => fail(text, retry), MEDIA_TIMEOUT_MS);
  }

  function start() {
    showOpening("Ouverture de la vidéo…", [action("Annuler", leaving)]);
    arm(
      "Le lecteur n’a pas pu établir les pistes audio. Le format ou le codec peut ne pas être pris en charge.",
    );
    try {
      video.src = streamUrl(account, item.type, item.id, item.extension);
    } catch {
      fail("L’adresse de lecture ne peut pas être établie.");
    }
  }

  function showTransport() {
    bar.hidden = false;
    transport.index = 1;
    transport.focus();
  }

  function togglePause() {
    if (!video.paused) video.pause();
    else
      void video.play().catch(() => fail("La reprise de la vidéo a échoué."));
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
  }

  function resumeAfterRetry() {
    if (phase === "ready" && wasPlaying) {
      if (seekTarget === undefined) watchPlayback();
      void video.play().catch(() => fail("La reprise de la vidéo a échoué."));
    }
  }

  function watchPlayback() {
    arm("La lecture ne progresse plus.", () => {
      restoreVideo();
      resumeAfterRetry();
    });
  }

  function renderCaption() {
    if (subtitles?.kind === "embedded") {
      const count = subtitles.track.cues?.length ?? 0;
      if (count !== cueCount) {
        cueCount = count;
        cues = embeddedCues(subtitles.track);
      }
    }
    const text =
      phase === "ready" &&
      subtitles &&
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
    return `${selection.label} : ${selection.state === "timeout" ? "changement non confirmé après 5 s" : "changement impossible"}.`;
  }

  function updateNotice() {
    const messages = [playbackNote, audioNote, textNote];
    for (const channel of ["audio", "subtitles"] as const) {
      if (!updates[channel] || panel?.name === channel) continue;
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
      else selection.state = outcome;
      changed(outcome !== "confirmed");
    };
    const selection: Selection = {
      label,
      controller,
      state: "pending",
      retry,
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
          confirm();
          if (preplay) startVideo();
        }, 50);
        signal.addEventListener("abort", () => clearInterval(poll), {
          once: true,
        });
      },
    );
  }

  function establishAudio() {
    if (phase !== "opening" || video.readyState < 1) return;
    const listed = audioTracks(video);
    if (audioRetry && listed.length > 0) {
      const matches = listed.filter(
        ({ language, label, kind }) =>
          language === audioRetry.language &&
          label === audioRetry.label &&
          kind === audioRetry.kind,
      );
      if (matches.length === 1) {
        clearTimeout(watchdog);
        selectAudio(matches[0], true);
      } else {
        fail("La piste à réessayer ne peut pas être identifiée.", () =>
          restart(audioRetry),
        );
      }
      return;
    }
    const decision = preferredAudio(listed, defaults.audio);
    if (decision.kind === "unknown") return;
    clearTimeout(watchdog);
    if (decision.kind === "select") {
      if (decision.fallback)
        audioNote = `${LANGUAGES[defaults.audio]} indisponible : ${trackLabel(decision.track, 0)} sera utilisée pour cette lecture.`;
      selectAudio(decision.track, true);
    } else {
      phase = "choose";
      const reason =
        decision.reason === "unknown"
          ? `${LANGUAGES[defaults.audio]} : disponibilité inconnue.`
          : decision.reason === "multiple"
            ? `Plusieurs pistes correspondent à ${LANGUAGES[defaults.audio]}.`
            : `${LANGUAGES[defaults.audio]} indisponible.`;
      showOpening(`${reason} Choisissez la piste audio pour cette lecture.`, [
        ...decision.choices.map((track, i) =>
          action(trackLabel(track, i), () => selectAudio(track, true)),
        ),
        action("Retour", leaving),
      ]);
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
        clearTimeout(watchdog);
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
    return [
      ...embeddedTracks(video)
        .filter((track) => embeddedCues(track).length > 0)
        .map((track): SubtitleChoice => ({ kind: "embedded", track })),
      ...external.map((source): SubtitleChoice => ({
        kind: "external",
        source,
      })),
    ];
  }

  function chooseDefaultText() {
    if (defaults.subtitles === "off") return;
    const matching = subtitleChoices().filter(
      (choice) => subtitleLanguage(choice) === defaults.subtitles,
    );
    const embedded = matching.filter((choice) => choice.kind === "embedded");
    const preferred = embedded.length ? embedded : matching;
    if (preferred.length === 1) {
      selectText(preferred[0]);
    } else {
      const name = LANGUAGES[defaults.subtitles];
      const listed =
        item.textSources.status === "listed" ? item.textSources : null;
      const embedded = embeddedTracks(video);
      const complete =
        embedded.length > 0 &&
        embedded.every(
          (track) =>
            languageOf(track.language) && embeddedCues(track).length > 0,
        );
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

  function selectText(choice: SubtitleChoice | null) {
    textNote = "";
    const label = choice ? subtitleLabel(choice, 0) : "Sous-titres désactivés";
    begin(
      "subtitles",
      label,
      () => selectText(choice),
      (signal, confirm, reject) => {
        const use = (ready: Cue[]) => {
          if (signal.aborted) return;
          if (choice && ready.length === 0) {
            reject();
            return;
          }
          if (choice && !sameSubtitle(choice, lastSubtitles)) offset = 0;
          if (choice) lastSubtitles = choice;
          subtitles = choice;
          cues = ready;
          cueCount =
            choice?.kind === "embedded" ? (choice.track.cues?.length ?? 0) : 0;
          renderCaption();
          confirm();
          if (panel?.name === "timing") panel.refresh();
        };
        if (choice?.kind === "external") {
          void readSidecar(choice.source, signal).then(use, reject);
        } else {
          use(choice ? embeddedCues(choice.track) : []);
        }
      },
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
    content.append(heading, info, buttons);
    layer.append(content);
    const list = new FocusList([]);
    followFocus(buttons, () => list);
    const leave = () => app.stack.dismiss(layerScreen);
    let first = true;
    let adjustment = false;
    let errorDismissed: Selection | undefined;
    const hideError = () => {
      if (name !== "timing") errorDismissed = updates[name];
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
      let activeIndex = -1;
      adjustment = false;
      if (troublesome) {
        info.textContent = selectionMessage(name as Channel);
        next.push(
          action("Réessayer", selection.retry),
          action("Retour", hideError),
        );
      } else if (name === "audio") {
        info.textContent = selectionMessage(name) || audioNote;
        next.push(
          ...audioTracks(video).map((track, i) => {
            const button = action(trackLabel(track, i), () =>
              selectAudio(track),
            );
            const selected = audio === track && audioConfirmed(video, track);
            button.setAttribute("aria-pressed", String(selected));
            if (selected) activeIndex = i;
            return button;
          }),
        );
      } else if (name === "subtitles") {
        const choices = subtitleChoices();
        info.textContent =
          selectionMessage(name) ||
          textNote ||
          (subtitles ? subtitleLabel(subtitles, 0) : "Sous-titres désactivés");
        const off = action("Désactiver", () => selectText(null));
        off.setAttribute("aria-pressed", String(subtitles === null));
        if (!subtitles) activeIndex = 0;
        next.push(
          off,
          ...choices.map((choice, i) => {
            const button = action(subtitleLabel(choice, i), () =>
              selectText(choice),
            );
            const selected = sameSubtitle(subtitles, choice);
            button.setAttribute("aria-pressed", String(selected));
            if (selected) activeIndex = i + 1;
            return button;
          }),
        );
        if (textNote && defaults.subtitles !== "off")
          next.push(action("Réessayer la langue préférée", chooseDefaultText));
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
      if (!troublesome && !adjustment) next.push(action("Retour", leave));
      const restore =
        first || forceFocus || buttons.contains(document.activeElement);
      list.items = next;
      if (troublesome && (first || forceFocus)) list.index = 0;
      else if (first) list.index = Math.max(0, activeIndex);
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
    panel = { name, screen: layerScreen, refresh };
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
      clearTimeout(watchdog);
      if (frame !== undefined) cancelAnimationFrame(frame);
      retire("audio");
      retire("subtitles");
      video.pause();
      video.removeAttribute("src");
      video.load();
    },
  };

  video.addEventListener("loadedmetadata", establishAudio);
  video.addEventListener("loadeddata", establishAudio);
  video.addEventListener("canplay", establishAudio);
  video.textTracks?.addEventListener?.("addtrack", () => embeddedTracks(video));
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
    clearTimeout(watchdog);
    seekTarget = undefined;
    lastProgress = video.currentTime;
    if (!video.paused) watchPlayback();
    updateClock();
    renderCaption();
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
    if (phase === "ready") {
      wasPlaying = false;
      if (seekTarget === undefined) {
        clearTimeout(watchdog);
        watchdog = undefined;
      }
    }
    playPause.textContent = "Reprendre";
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
