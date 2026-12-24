import { toRef, type Ref } from "../api/catalog";
import { scopeKey, type StorageLike } from "./account";
import type { Kind } from "./library";

export interface Favorite {
  kind: Kind;
  id: Ref;
}

const VERSION = 1;
const LIMIT = 200;
const NAME = "favorites";

export const favoriteKey = ({ kind, id }: Favorite) => `${kind}:${id}`;

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function decode(value: unknown): Favorite | null {
  const data = object(value);
  const kind = data?.kind;
  const id = toRef(data?.id);
  return id !== null && (kind === "movies" || kind === "series")
    ? { kind, id }
    : null;
}

function read(storage: StorageLike, scope: string) {
  let raw: string | null;
  try {
    raw = storage.getItem(scopeKey(scope, NAME));
  } catch {
    return { entries: [], writable: false };
  }
  if (raw !== null) {
    let saved: Record<string, unknown> | null;
    try {
      saved = object(JSON.parse(raw));
    } catch {
      saved = null;
    }
    if (typeof saved?.version === "number" && saved.version > VERSION)
      return { entries: [], writable: false };
    if (saved?.version === VERSION && Array.isArray(saved.entries)) {
      const entries = new Map<string, Favorite>();
      for (const value of saved.entries) {
        const entry = decode(value);
        if (entry && !entries.has(favoriteKey(entry)))
          entries.set(favoriteKey(entry), entry);
        if (entries.size === LIMIT) break;
      }
      return { entries: [...entries.values()], writable: true };
    }
  }
  return { entries: [], writable: true };
}

export function readFavorites(storage: StorageLike, scope: string): Favorite[] {
  return read(storage, scope).entries;
}

/** Changes membership without storing a title, URL or other provider metadata. */
export function saveFavorite(
  storage: StorageLike,
  scope: string,
  item: Favorite,
  selected: boolean,
): boolean {
  const entry = decode(item);
  const { entries, writable } = read(storage, scope);
  if (!entry || !writable) return false;
  const key = favoriteKey(entry);
  const remaining = entries.filter((saved) => favoriteKey(saved) !== key);
  if (selected === (remaining.length !== entries.length)) return true;
  if (selected) remaining.unshift(entry);
  try {
    const value = JSON.stringify({
      version: VERSION,
      entries: remaining.slice(0, LIMIT),
    });
    const name = scopeKey(scope, NAME);
    storage.setItem(name, value);
    return storage.getItem(name) === value;
  } catch {
    return false;
  }
}
