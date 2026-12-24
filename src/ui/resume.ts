import { XtreamError } from "../api/errors";
import {
  readWatchEntry,
  resumePoint,
  type WatchSample,
} from "../store/watch-history";
import type { App } from "./app";
import { playback, type Playable } from "./playback";
import { action, FocusList, followFocus, type Screen } from "./stack";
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

export function resumeChoice(
  app: App,
  title: string,
  point: WatchSample,
  load: (signal: AbortSignal) => Promise<Playable>,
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
  const leave = () => app.stack.dismiss(screen);
  const screen: Screen = {
    element,
    overlay: true,
    show: () => focus.focus(),
    handleKey(key) {
      if (key === "left" || key === "right")
        return focus.move(key === "left" ? -1 : 1);
      return false;
    },
    dispose: () => pending?.abort(),
  };
  function show(text: string, buttons: HTMLButtonElement[]) {
    message.textContent = text;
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
    show("Vérification du titre…", [action("Annuler", leave)]);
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
          ? [action("Réessayer", () => void start(resume))]
          : []),
        action("Retour", leave),
      ]);
    }
  }

  show(`Position enregistrée : ${runtime(Math.floor(point.position))}.`, [
    action("Reprendre", () => void start(point)),
    action("Recommencer", () => void start()),
  ]);
  return screen;
}
