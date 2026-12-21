import {
  LANGUAGES,
  readLanguages,
  saveLanguages,
  type Language,
} from "../store/languages";
import type { App } from "./app";
import { action, FocusList, followFocus, type Screen } from "./stack";

const audioOptions = Object.keys(LANGUAGES) as Language[];
const subtitleOptions = ["off", ...audioOptions] as const;

export function languages(app: App): Screen {
  if (!app.account) throw new Error("No configured account");
  const { scope } = app.account;
  const { value: draft, unreadable } = readLanguages(app.storage, scope);
  const element = document.createElement("section");
  element.className = "screen language-settings";
  const title = document.createElement("h1");
  title.textContent = "Langues";
  const note = document.createElement("p");
  note.className = "status-message";
  note.setAttribute("role", "status");
  note.textContent = unreadable
    ? "Préférences illisibles. Enregistrez de nouveaux choix pour les remplacer."
    : "Gauche / Droite : modifier la valeur";
  const audio = action("", () => change(1));
  const subtitles = action("", () => change(1));
  const save = action("Enregistrer", () => {
    if (saveLanguages(app.storage, scope, draft)) app.stack.dismiss(screen);
    else
      note.textContent =
        "Échec de l’enregistrement : les anciens choix sont conservés.";
  });
  const focus = new FocusList([audio, subtitles, save]);
  followFocus(element, () => focus);
  element.append(title, note, audio, subtitles, save);

  function render() {
    audio.textContent = `Audio : ${LANGUAGES[draft.audio]}`;
    subtitles.textContent = `Sous-titres : ${draft.subtitles === "off" ? "Désactivés" : LANGUAGES[draft.subtitles]}`;
  }

  function change(delta: -1 | 1) {
    if (focus.index === 0) {
      const next = audioOptions[audioOptions.indexOf(draft.audio) + delta];
      if (!next) return false;
      draft.audio = next;
    } else if (focus.index === 1) {
      const next =
        subtitleOptions[subtitleOptions.indexOf(draft.subtitles) + delta];
      if (!next) return false;
      draft.subtitles = next;
    } else return false;
    render();
    return true;
  }

  const screen: Screen = {
    element,
    show: () => focus.focus(),
    handleKey(key) {
      if (key === "up" || key === "down")
        return focus.move(key === "up" ? -1 : 1);
      if (key === "left" || key === "right")
        return change(key === "left" ? -1 : 1);
      return false;
    },
  };
  render();
  return screen;
}
