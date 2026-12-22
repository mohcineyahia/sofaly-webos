import type { Category, Listing, Movie, Series } from "../api/catalog";
import { scopeKey, type StorageLike } from "./account";

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const CACHE_BUDGET_BYTES = 2 * 1024 * 1024;

/**
 * Only list results are cached. Details are excluded because they may hold subtitle
 * addresses, and lists never contain stream addresses or artwork bytes.
 */
export type CachedList = Listing<Category> | Listing<Movie> | Listing<Series>;

export interface CacheHit<T extends CachedList> {
  data: T;
  savedAt: number;
  /** False after 24 hours or when the saved date is in the future or unreadable. */
  fresh: boolean;
  /** False when the list lives only in memory, so coverage after a relaunch is reduced. */
  stored: boolean;
}

const NAME = /^[A-Za-z0-9_.:-]{1,80}$/;
// Only these list fields are persisted, so detail-only data such as subtitle addresses
// can never reach storage, whatever object a caller passes.
const LIST_FIELDS = [
  "id",
  "name",
  "categoryIds",
  "extension",
  "poster",
] as const;

function listOnly(data: CachedList): CachedList {
  const items = data.items.map((item) => {
    const kept: Record<string, unknown> = {};
    for (const field of LIST_FIELDS) {
      if (field in item)
        kept[field] = (item as unknown as Record<string, unknown>)[field];
    }
    return kept;
  });
  return {
    items,
    omitted: data.omitted,
    ...(data.categoryOnly === true ? { categoryOnly: true } : {}),
  } as unknown as CachedList;
}
// Created on first use: the CI package check runs the entry with a document only.
let encoder: TextEncoder | null = null;

function bytes(key: string, value: string): number {
  encoder ??= new TextEncoder();
  return encoder.encode(key).length + encoder.encode(value).length;
}

/**
 * Disposable catalog cache for one account scope, kept within 2 MiB of serialized UTF-8.
 * Under storage pressure it evicts its own oldest entries, never other records, and
 * falls back to memory.
 */
export class CatalogCache {
  private readonly memory = new Map<
    string,
    { data: CachedList; savedAt: number; stored: boolean }
  >();
  private readonly prefix: string;

  constructor(
    private readonly storage: StorageLike,
    scope: string,
    private readonly now: () => number = Date.now,
  ) {
    this.prefix = scopeKey(scope, "cache.");
  }

  read<T extends CachedList>(name: string): CacheHit<T> | null {
    const key = this.key(name);
    let entry = this.memory.get(name);
    if (!entry) {
      let raw: string | null;
      try {
        raw = this.storage.getItem(key);
      } catch {
        return null; // An unreadable store is a cache miss.
      }
      const saved = this.decode(raw);
      if (!saved) return null;
      entry = { ...saved, stored: true };
      this.memory.set(name, entry);
    }
    const age = this.now() - entry.savedAt;
    return {
      data: entry.data as T,
      savedAt: entry.savedAt,
      fresh: Number.isFinite(age) && age >= 0 && age < CACHE_TTL_MS,
      stored: entry.stored,
    };
  }

  /** Saves a complete, successful list. Returns whether it was persisted. */
  write(name: string, data: CachedList): boolean {
    const key = this.key(name);
    const savedAt = this.now();
    const value = JSON.stringify({ savedAt, data: listOnly(data) });
    const size = bytes(key, value);
    let stored = false;
    try {
      // Write only when eviction confirmed enough room, so the budget holds.
      if (
        size <= CACHE_BUDGET_BYTES &&
        this.evict(CACHE_BUDGET_BYTES - size, key)
      ) {
        stored = this.trySet(key, value);
        if (!stored && this.evict(0, key)) stored = this.trySet(key, value);
      }
    } catch {
      stored = false; // Enumeration failed: fall back to memory.
    }
    if (!stored) this.remove(key);
    this.memory.set(name, { data, savedAt, stored });
    return stored;
  }

  clear() {
    this.memory.clear();
    try {
      for (const { key } of this.entries()) this.remove(key);
    } catch {
      // Leftovers stay scoped to this account and are removed with it.
    }
  }

  /** Serialized UTF-8 size of the persisted entries. */
  size(): number {
    return this.entries().reduce((total, entry) => total + entry.size, 0);
  }

  private key(name: string): string {
    if (!NAME.test(name)) throw new Error("Invalid cache entry name");
    return this.prefix + name;
  }

  private decode(
    raw: string | null,
  ): { data: CachedList; savedAt: number } | null {
    if (!raw) return null;
    try {
      const saved = JSON.parse(raw) as { savedAt?: unknown; data?: CachedList };
      const data = saved.data;
      if (
        !data ||
        !Array.isArray(data.items) ||
        typeof data.omitted !== "number"
      )
        return null;
      // An unreadable date becomes NaN, which read() reports as stale.
      return {
        data,
        savedAt: typeof saved.savedAt === "number" ? saved.savedAt : NaN,
      };
    } catch {
      return null;
    }
  }

  private entries() {
    const found: { key: string; size: number; savedAt: number }[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i);
      if (!key?.startsWith(this.prefix)) continue;
      const value = this.storage.getItem(key) ?? "";
      const savedAt = this.decode(value)?.savedAt;
      found.push({ key, size: bytes(key, value), savedAt: savedAt ?? NaN });
    }
    return found;
  }

  /**
   * Removes the oldest other entries (unreadable dates first) until at most `limit` bytes
   * remain, counting only confirmed removals. Returns whether the limit was reached.
   */
  private evict(limit: number, except: string): boolean {
    const others = this.entries()
      .filter((entry) => entry.key !== except)
      .sort(
        (a, b) =>
          (Number.isFinite(a.savedAt) ? a.savedAt : -Infinity) -
          (Number.isFinite(b.savedAt) ? b.savedAt : -Infinity),
      );
    let total = others.reduce((sum, entry) => sum + entry.size, 0);
    for (const entry of others) {
      if (total <= limit) break;
      if (!this.remove(entry.key)) continue;
      total -= entry.size;
      for (const [name, cached] of this.memory) {
        if (this.prefix + name === entry.key) cached.stored = false;
      }
    }
    return total <= limit;
  }

  private trySet(key: string, value: string): boolean {
    try {
      this.storage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  /** Returns whether the key is confirmed gone. */
  private remove(key: string): boolean {
    try {
      this.storage.removeItem(key);
      return this.storage.getItem(key) === null;
    } catch {
      return false;
    }
  }
}
