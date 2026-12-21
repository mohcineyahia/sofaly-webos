import { scopeKey, type StorageLike } from "./account";

export const LANGUAGES = {
  fr: "Français",
  en: "Anglais",
  es: "Espagnol",
  de: "Allemand",
  it: "Italien",
  pt: "Portugais",
  ar: "Arabe",
} as const;

export type Language = keyof typeof LANGUAGES;
export interface Languages {
  audio: Language;
  subtitles: Language | "off";
}

const DEFAULTS: Languages = { audio: "fr", subtitles: "off" };

function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && Object.hasOwn(LANGUAGES, value);
}

export function readLanguages(
  storage: StorageLike,
  scope: string,
): { value: Languages; unreadable: boolean } {
  try {
    const raw = storage.getItem(scopeKey(scope, "languages"));
    if (raw === null) return { value: { ...DEFAULTS }, unreadable: false };
    const saved: unknown = JSON.parse(raw);
    if (
      saved &&
      typeof saved === "object" &&
      "audio" in saved &&
      "subtitles" in saved
    ) {
      const { audio, subtitles } = saved;
      if (isLanguage(audio) && (subtitles === "off" || isLanguage(subtitles)))
        return { value: { audio, subtitles }, unreadable: false };
    }
  } catch {
    // Keep an unreadable record intact until the viewer explicitly saves new choices.
  }
  return { value: { ...DEFAULTS }, unreadable: true };
}

export function saveLanguages(
  storage: StorageLike,
  scope: string,
  value: Languages,
) {
  try {
    storage.setItem(scopeKey(scope, "languages"), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
