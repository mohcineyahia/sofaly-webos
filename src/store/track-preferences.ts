import { isNativeTextFormat } from "../player/native-text";
import type { TrackIdentity, TrackIntent } from "../player/tracks";
import { scopeKey, type StorageLike } from "./account";
import { watchKey, type WatchId } from "./watch-history";

const VERSION = 1;
const LIMIT = 200;
const NAME = "track-preferences";
const REF = "[A-Za-z0-9_.-]{1,64}";
const TITLE = new RegExp(
  `^(?:movie:${REF}|episode:${REF}:${REF}:\\d+:(?:\\d+|\\?))$`,
);

function titleKey(item: WatchId): string {
  const key = watchKey(item);
  return item.kind === "episode"
    ? `${key}:${item.season}:${item.episode ?? "?"}`
    : key;
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function identity(value: unknown, subtitle = false): TrackIdentity | undefined {
  const { language, kind, label } = object(value) ?? {};
  if (
    typeof language !== "string" ||
    !/^(?:[a-z]{2,3}(?:[-_][a-z0-9]{1,8}){0,4})?$/i.test(language.trim()) ||
    typeof kind !== "string" ||
    !(subtitle && kind.startsWith("native:")
      ? isNativeTextFormat(kind.slice("native:".length))
      : /^[A-Za-z0-9:_-]{0,48}$/.test(kind)) ||
    typeof label !== "string" ||
    label.length > 160 ||
    /:\/\/|\/\/|\/(?:movie|series)\/|(?:username|password)=/i.test(label) ||
    (!language.trim() && !label.trim())
  )
    return;
  return { language: language.trim(), kind, label };
}

function intent(value: unknown): TrackIntent | undefined {
  const data = object(value);
  const audio = identity(data?.audio);
  const subtitles =
    data?.subtitles === null ? null : identity(data?.subtitles, true);
  if (!audio && subtitles === undefined) return;
  return {
    ...(audio ? { audio } : {}),
    ...(subtitles === undefined ? {} : { subtitles }),
  };
}

function read(storage: StorageLike, scope: string) {
  const entries = new Map<string, TrackIntent>();
  let raw: string | null;
  try {
    raw = storage.getItem(scopeKey(scope, NAME));
  } catch {
    return { entries, writable: false };
  }
  if (raw !== null) {
    let saved: Record<string, unknown> | null;
    try {
      saved = object(JSON.parse(raw));
    } catch {
      saved = null;
    }
    if (typeof saved?.version === "number" && saved.version > VERSION)
      return { entries, writable: false };
    if (saved?.version === VERSION && Array.isArray(saved.entries)) {
      for (const raw of saved.entries) {
        const data = object(raw);
        const key = data?.key;
        const value = intent(data);
        if (
          typeof key === "string" &&
          TITLE.test(key) &&
          value &&
          !entries.has(key)
        )
          entries.set(key, value);
        if (entries.size === LIMIT) break;
      }
    }
  }
  return { entries, writable: true };
}

export function readTrackIntent(
  storage: StorageLike,
  scope: string,
  item: WatchId,
) {
  return read(storage, scope).entries.get(titleKey(item));
}

/** Changes only the confirmed channel; playback history is an independent record. */
export function saveTrackIntent(
  storage: StorageLike,
  scope: string,
  item: WatchId,
  patch: TrackIntent,
): boolean {
  const key = titleKey(item);
  const value = intent(patch);
  if (
    !TITLE.test(key) ||
    !value ||
    (patch.audio !== undefined && !value.audio) ||
    (patch.subtitles !== undefined && value.subtitles === undefined)
  )
    return false;
  const { entries, writable } = read(storage, scope);
  if (!writable) return false;
  const updated = { ...entries.get(key), ...value };
  entries.delete(key);
  try {
    const raw = JSON.stringify({
      version: VERSION,
      entries: [
        { key, ...updated },
        ...[...entries]
          .slice(0, LIMIT - 1)
          .map(([key, value]) => ({ key, ...value })),
      ],
    });
    const name = scopeKey(scope, NAME);
    storage.setItem(name, raw);
    return storage.getItem(name) === raw;
  } catch {
    return false;
  }
}
