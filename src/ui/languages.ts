import {
  LANGUAGES,
  readLanguages,
  saveLanguages,
  type Language,
} from "../store/languages";
import type { App } from "./app";
import { action, FocusList, followFocus, type Screen } from "./stack";

type Value = Language | "off";

/** One default the screen edits: its row title, the values it offers and the draft it edits. */
interface Setting<T extends Value> {
  title: string;
  values: readonly T[];
  get(): T;
  set(value: T): void;
}

/**
 * The defaults offered. The store still reads any language saved from the wider list
 * before M5; the row shows it as-is until the viewer picks one of these.
 */
const audioOptions: readonly Language[] = ["fr", "en"];
const subtitleOptions: readonly Value[] = ["off", ...audioOptions];
let sheets = 0;

function valueLabel(value: Value) {
  return value === "off" ? "Désactivés" : LANGUAGES[value];
}

/**
 * Languages screen: the default audio and subtitle languages, each on a row that opens a
 * sheet of values. Choices stay a draft until Enregistrer; Back discards them.
 */
export function languages(app: App): Screen {
  if (!app.account) throw new Error("No configured account");
  const { scope } = app.account;
  const { value: draft, unreadable } = readLanguages(app.storage, scope);
  const element = document.createElement("section");
  element.className = "screen language-settings";
  const title = document.createElement("h1");
  title.textContent = "Langues";
  const caption = document.createElement("p");
  caption.className = "caption";
  caption.textContent =
    "Langues demandées au lancement d’un film ou d’un épisode. Sans l’audio choisi, Sofaly prend la piste principale du titre ou vous demande de choisir ; sans les sous-titres choisis, ils restent désactivés. Vous pouvez toujours changer de piste pendant la lecture.";
  const note = document.createElement("p");
  note.className = "status-message";
  note.setAttribute("role", "status");
  note.textContent = unreadable
    ? "Préférences illisibles. Enregistrez de nouveaux choix pour les remplacer."
    : "";
  note.hidden = !unreadable;

  const audio = row({
    title: "Audio par défaut",
    values: audioOptions,
    get: () => draft.audio,
    set: (value) => (draft.audio = value),
  });
  const subtitles = row({
    title: "Sous-titres par défaut",
    values: subtitleOptions,
    get: () => draft.subtitles,
    set: (value) => (draft.subtitles = value),
  });
  const save = action("Enregistrer", () => {
    if (saveLanguages(app.storage, scope, draft)) {
      app.stack.dismiss(screen);
      return;
    }
    note.textContent =
      "Échec de l’enregistrement : les anciens choix sont conservés.";
    note.hidden = false;
  });
  save.classList.add("language-save");
  const focus = new FocusList([audio.element, subtitles.element, save]);
  followFocus(element, () => focus);
  element.append(title, caption, note, audio.element, subtitles.element, save);

  function row<T extends Value>(setting: Setting<T>) {
    const name = document.createElement("span");
    name.className = "setting-name";
    name.textContent = setting.title;
    const value = document.createElement("span");
    value.className = "setting-value";
    value.textContent = valueLabel(setting.get());
    const element = action("", () => choose(setting, value));
    element.classList.add("setting-row");
    element.setAttribute("aria-haspopup", "dialog");
    element.replaceChildren(name, value);
    return { element };
  }

  /** Opens the sheet of values for one setting; OK picks one, Back leaves the draft as it was. */
  function choose<T extends Value>(setting: Setting<T>, shown: HTMLElement) {
    const layer = document.createElement("div");
    layer.className = "sheet-layer";
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.setAttribute("role", "dialog");
    const heading = document.createElement("h2");
    heading.id = `language-sheet-${++sheets}`;
    heading.textContent = setting.title;
    sheet.setAttribute("aria-labelledby", heading.id);
    const list = document.createElement("div");
    list.className = "sheet-list";
    const current = setting.get();
    const options = setting.values.map((value) => {
      const option = action(valueLabel(value), () => {
        setting.set(value);
        shown.textContent = valueLabel(value);
        app.stack.dismiss(layerScreen);
      });
      option.setAttribute("aria-pressed", String(value === current));
      return option;
    });
    list.append(...options);
    sheet.append(heading, list);
    layer.append(sheet);
    const choices = new FocusList(
      options,
      Math.max(0, setting.values.indexOf(current)),
    );
    choices.scroller = list;
    followFocus(list, () => choices);
    const layerScreen: Screen = {
      element: layer,
      overlay: true,
      show: () => choices.focus(),
      handleKey(key) {
        if (key === "up" || key === "down")
          return choices.move(key === "up" ? -1 : 1);
        return false;
      },
    };
    app.stack.push(layerScreen);
  }

  const screen: Screen = {
    element,
    show: () => focus.focus(),
    handleKey(key) {
      if (key === "up" || key === "down")
        return focus.move(key === "up" ? -1 : 1);
      return false;
    },
  };
  return screen;
}
