import { XtreamError } from "../api/errors";
import {
  readWatchEntry,
  resumePoint,
  type WatchSample,
} from "../store/watch-history";
import type { App } from "./app";
import { playback, type Playable } from "./playback";
import { action, FocusList, followFocus, type Screen } from "./stack";
import { messages } from "./i18n";
import { failureMessage, isRecoverable } from "./status";
import { runtime } from "./time";

/** Details use the same confirmation as the Home shortcut when there is a saved point. */
export function playTitle(app: App, item: Playable) {
  const point =
    app.account && item.watch
      ? resumePoint(readWatchEntry(app.storage, app.account.scope, item.watch))
      : undefined;
  app.stack.push(
    point
      ? resumeChoice(app, item.title, point, async () => item)
      : playback(app, item),
  );
}

const text = messages(
  {
    checking: "Vérification du titre…",
    cancel: "Annuler",
    retry: "Réessayer",
    back: "Retour",
    saved: (position: string) => `Position enregistrée : ${position}.`,
    resume: "Reprendre",
    restart: "Recommencer",
    play: "Lire",
    fromStart: "Lecture depuis le début.",
    detail: "Voir la fiche",
  },
  {
    checking: "Checking the title…",
    cancel: "Cancel",
    retry: "Retry",
    back: "Back",
    saved: (position: string) => `Saved position: ${position}.`,
    resume: "Resume",
    restart: "Start over",
    play: "Play",
    fromStart: "Plays from the start.",
    detail: "View details",
  },
);

export function resumeChoice(
  app: App,
  title: string,
  /** Without a saved point, the title is checked and starts from the beginning at once. */
  point: WatchSample | undefined,
  load: (signal: AbortSignal) => Promise<Playable>,
  /** The title's detail, offered as a third choice; it replaces this prompt. */
  detail?: () => Screen,
): Screen {
  const active = app.account;
  const element = document.createElement("section");
  element.className = "dialog-layer";
  const dialog = document.createElement("div");
  dialog.className = "dialog";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "resume-title");
  dialog.setAttribute("aria-describedby", "resume-message");
  const heading = document.createElement("h2");
  heading.id = "resume-title";
  heading.textContent = title;
  const message = document.createElement("p");
  message.className = "dialog-message";
  message.id = "resume-message";
  message.setAttribute("role", "status");
  const actions = document.createElement("div");
  actions.className = "dialog-actions";
  dialog.append(heading, message, actions);
  element.append(dialog);

  const focus = new FocusList([]);
  followFocus(actions, () => focus);
  let pending: AbortController | undefined;
  let started = false;
  const leave = () => app.stack.dismiss(screen);
  const screen: Screen = {
    element,
    overlay: true,
    show() {
      if (!point && !detail && !started) {
        started = true;
        void start();
      } else focus.focus();
    },
    handleKey(key) {
      if (key === "left" || key === "right")
        return focus.move(key === "left" ? -1 : 1);
      return false;
    },
    dispose: () => pending?.abort(),
  };
  function show(line: string, buttons: HTMLButtonElement[]) {
    message.textContent = line;
    focus.index = 0;
    focus.items = buttons;
    actions.replaceChildren(...buttons);
    if (app.stack.isTop(screen)) focus.focus();
  }
  async function start(resume?: WatchSample) {
    if (
      pending ||
      !active ||
      active !== app.account ||
      !app.stack.isTop(screen)
    )
      return;
    const request = new AbortController();
    pending = request;
    show(text().checking, [action(text().cancel, leave)]);
    const current = () =>
      !request.signal.aborted &&
      app.stack.isTop(screen) &&
      app.account === active;
    try {
      const item = await load(request.signal);
      if (current() && leave())
        app.stack.push(playback(app, { ...item, resume }));
    } catch (error) {
      if (!current()) return;
      pending = undefined;
      if (error instanceof XtreamError && error.kind === "refused") {
        app.sessionRefused();
        return;
      }
      show(failureMessage(error), [
        ...(isRecoverable(error)
          ? [action(text().retry, () => void start(resume))]
          : []),
        action(text().back, leave),
      ]);
    }
  }

  function openDetail() {
    if (!detail || pending || active !== app.account) return;
    if (leave()) app.stack.push(detail());
  }
  const more = detail ? [action(text().detail, openDetail)] : [];
  if (point)
    show(text().saved(runtime(Math.floor(point.position))), [
      action(text().resume, () => void start(point)),
      action(text().restart, () => void start()),
      ...more,
    ]);
  else if (detail)
    show(text().fromStart, [action(text().play, () => void start()), ...more]);
  return screen;
}
