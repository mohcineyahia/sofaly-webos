import {
  readLanguages,
  saveLanguages,
  type Language,
} from "../store/languages";
import type { App } from "./app";
import {
  languageName,
  locale,
  LOCALE_NAMES,
  LOCALES,
  messages,
  readLocale,
  saveLocale,
  setLocale,
  type Locale,
} from "./i18n";
import { action, FocusList, followFocus, type Screen } from "./stack";

type Value = Language | "off";

const text = messages(
  {
    title: "Langues",
    caption:
      "Langues demandées au lancement d’un film ou d’un épisode. Sans l’audio choisi, Sofaly prend la piste principale du titre ou vous demande de choisir ; sans les sous-titres choisis, ils restent désactivés. Vous pouvez toujours changer de piste pendant la lecture.",
    unreadable:
      "Préférences illisibles. Enregistrez de nouveaux choix pour les remplacer.",
    interface: "Langue de l’interface",
    audio: "Audio par défaut",
    subtitles: "Sous-titres par défaut",
    off: "Désactivés",
    save: "Enregistrer",
    saveFailed: "Échec de l’enregistrement : les anciens choix sont conservés.",
    partialSave:
      "Échec de l’enregistrement des langues par défaut. La langue de l’interface est enregistrée pour le prochain lancement.",
  },
  {
    title: "Languages",
    caption:
      "Languages requested when a film or an episode starts. Without the chosen audio, Sofaly takes the title’s main track or asks you to choose; without the chosen subtitles, they stay off. You can always change tracks during playback.",
    unreadable: "Preferences unreadable. Save new choices to replace them.",
    interface: "Interface language",
    audio: "Default audio",
    subtitles: "Default subtitles",
    off: "Off",
    save: "Save",
    saveFailed: "Saving failed: the previous choices are kept.",
    partialSave:
      "Saving the default languages failed. The interface language is saved for the next launch.",
  },
);

/** One choice the screen edits: its row title, the values it offers and the draft it edits. */
interface Setting<T extends string> {
  title: string;
  values: readonly T[];
  label(value: T): string;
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
  return value === "off" ? text().off : languageName(value);
}

/**
 * Languages screen: the interface language (this TV's, for every account), then the
 * default audio and subtitle languages, each on a row that opens a sheet of values.
 * Choices stay a draft until Enregistrer; Back discards them. A new interface language
 * redraws the interface from Home.
 */
export function languages(app: App): Screen {
  if (!app.account) throw new Error("No configured account");
  const { scope } = app.account;
  const { value: draft, unreadable } = readLanguages(app.storage, scope);
  let chosenLocale: Locale = readLocale(app.storage);
  const element = document.createElement("section");
  element.className = "screen language-settings";
  const title = document.createElement("h1");
  title.textContent = text().title;
  const caption = document.createElement("p");
  caption.className = "caption";
  caption.textContent = text().caption;
  const note = document.createElement("p");
  note.className = "status-message";
  note.setAttribute("role", "status");
  note.textContent = unreadable ? text().unreadable : "";
  note.hidden = !unreadable;

  const interfaceRow = row<Locale>({
    title: text().interface,
    values: LOCALES,
    label: (value) => LOCALE_NAMES[value],
    get: () => chosenLocale,
    set: (value) => (chosenLocale = value),
  });
  const audio = row<Language>({
    title: text().audio,
    values: audioOptions,
    label: valueLabel,
    get: () => draft.audio,
    set: (value) => (draft.audio = value),
  });
  const subtitles = row<Value>({
    title: text().subtitles,
    values: subtitleOptions,
    label: valueLabel,
    get: () => draft.subtitles,
    set: (value) => (draft.subtitles = value as Language | "off"),
  });
  const save = action(text().save, () => {
    const previous = locale();
    const changed = chosenLocale !== previous;
    // The interface language is written first, so a failed default write can undo it.
    // It is written on every Save so storage cannot stay out of step after a failed rollback.
    if (!saveLocale(app.storage, chosenLocale)) {
      note.textContent = text().saveFailed;
      note.hidden = false;
      return;
    }
    if (!saveLanguages(app.storage, scope, draft)) {
      const undone = !changed || saveLocale(app.storage, previous);
      note.textContent = undone ? text().saveFailed : text().partialSave;
      note.hidden = false;
      return;
    }
    if (changed) {
      setLocale(chosenLocale);
      app.restart();
    } else app.stack.dismiss(screen);
  });
  save.classList.add("language-save");
  const focus = new FocusList([
    interfaceRow.element,
    audio.element,
    subtitles.element,
    save,
  ]);
  followFocus(element, () => focus);
  element.append(
    title,
    caption,
    note,
    interfaceRow.element,
    audio.element,
    subtitles.element,
    save,
  );

  function row<T extends string>(setting: Setting<T>) {
    const name = document.createElement("span");
    name.className = "setting-name";
    name.textContent = setting.title;
    const value = document.createElement("span");
    value.className = "setting-value";
    value.textContent = setting.label(setting.get());
    const element = action("", () => choose(setting, value));
    element.classList.add("setting-row");
    element.setAttribute("aria-haspopup", "dialog");
    element.replaceChildren(name, value);
    return { element };
  }

  /** Opens the sheet of values for one setting; OK picks one, Back leaves the draft as it was. */
  function choose<T extends string>(setting: Setting<T>, shown: HTMLElement) {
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
      const option = action(setting.label(value), () => {
        setting.set(value);
        shown.textContent = setting.label(value);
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
