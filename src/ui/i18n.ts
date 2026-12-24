import type { StorageLike } from "../store/account";
import type { Language } from "../store/languages";

/** Interface languages. French is the default; provider titles are never translated. */
export type Locale = "fr" | "en";

export const LOCALES: readonly Locale[] = ["fr", "en"];

/** Each language named in itself, as language pickers do. */
export const LOCALE_NAMES: Record<Locale, string> = {
  fr: "Français",
  en: "English",
};

/** The choice belongs to the TV, not to an account: it applies before sign-in too. */
const KEY = "sofaly.interfaceLanguage";

let current: Locale = "fr";

export function locale(): Locale {
  return current;
}

export function setLocale(next: Locale) {
  current = next;
  globalThis.document?.documentElement?.setAttribute("lang", next);
}

function isLocale(value: unknown): value is Locale {
  return value === "fr" || value === "en";
}

/** The saved interface language, French when none is saved or the record is unreadable. */
export function readLocale(storage: StorageLike): Locale {
  try {
    const saved = storage.getItem(KEY);
    return isLocale(saved) ? saved : "fr";
  } catch {
    return "fr";
  }
}

export function saveLocale(storage: StorageLike, value: Locale): boolean {
  try {
    storage.setItem(KEY, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * One module's strings in both languages. The English table must have every key of the
 * French one with the same type, so a missing translation fails the type check. Read the
 * table at render time (`text().key`), never once at import, so a change of language
 * applies to the next screen drawn.
 */
export function messages<T extends Record<string, unknown>>(
  fr: T,
  en: { [K in keyof T]: T[K] },
): () => T {
  return () => (current === "en" ? en : fr);
}

/** A count in the interface language's digit grouping: "1 234" or "1,234". */
export function formatCount(value: number): string {
  return value.toLocaleString(current === "en" ? "en-GB" : "fr-FR");
}

/** "3 titres", "1 title": the count with its noun, singular for 0 and 1 in French only. */
export function counted(value: number, one: string, many: string): string {
  const plural = current === "en" ? value !== 1 : value > 1;
  return `${formatCount(value)} ${plural ? many : one}`;
}

const LANGUAGE_NAMES = messages(
  {
    fr: "Français",
    en: "Anglais",
    es: "Espagnol",
    de: "Allemand",
    it: "Italien",
    pt: "Portugais",
    ar: "Arabe",
  } as Record<Language, string>,
  {
    fr: "French",
    en: "English",
    es: "Spanish",
    de: "German",
    it: "Italian",
    pt: "Portuguese",
    ar: "Arabic",
  },
);

/** A track or default language named in the interface language. */
export function languageName(code: Language): string {
  return LANGUAGE_NAMES()[code];
}
