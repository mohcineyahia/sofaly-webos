import { expect, test } from "vitest";
import type { Listing, Movie } from "../api/catalog";
import { scopeKey } from "./account";
import { CACHE_BUDGET_BYTES, CACHE_TTL_MS, CatalogCache } from "./cache";
import { MemoryStorage } from "./memory-storage";

const SCOPE = "0123456789abcdef";
const OTHER = "fedcba9876543210";
const HOUR = 60 * 60 * 1000;

function movies(count: number, name = "Film synthétique"): Listing<Movie> {
  return {
    items: Array.from({ length: count }, (_, i) => ({
      id: String(i + 1),
      name: `${name} ${i + 1}`,
      categoryIds: [String((i % 30) + 1)],
      extension: "mp4",
      poster: null,
    })),
    omitted: 0,
  };
}

function setup(start = 1_000_000_000_000) {
  const storage = new MemoryStorage();
  const clock = { now: start };
  const cache = new CatalogCache(storage, SCOPE, () => clock.now);
  return { storage, clock, cache };
}

test("a list is fresh for 24 hours and survives a relaunch", () => {
  const { storage, clock, cache } = setup();
  expect(cache.read("vod")).toBeNull();
  expect(cache.write("vod", movies(3))).toBe(true);

  const relaunched = new CatalogCache(storage, SCOPE, () => clock.now);
  clock.now += CACHE_TTL_MS - 1;
  expect(relaunched.read("vod")).toMatchObject({
    fresh: true,
    stored: true,
    data: movies(3),
  });
  clock.now += 1;
  expect(relaunched.read("vod")).toMatchObject({
    fresh: false,
    data: movies(3),
  });
});

test("future and unreadable dates are stale", () => {
  const { storage, clock } = setup();
  storage.setItem(
    scopeKey(SCOPE, "cache.future"),
    JSON.stringify({ savedAt: clock.now + HOUR, data: movies(1) }),
  );
  storage.setItem(
    scopeKey(SCOPE, "cache.unreadable"),
    JSON.stringify({ savedAt: "yesterday", data: movies(1) }),
  );
  storage.setItem(scopeKey(SCOPE, "cache.broken"), "{");
  const cache = new CatalogCache(storage, SCOPE, () => clock.now);
  expect(cache.read("future")?.fresh).toBe(false);
  expect(cache.read("unreadable")?.fresh).toBe(false);
  expect(cache.read("broken")).toBeNull();
});

test("the 3,001-title list fits and the cache stays within 2 MiB", () => {
  const { cache, clock } = setup();
  expect(cache.write("vod", movies(3001))).toBe(true);
  for (let i = 0; i < 20; i++) {
    clock.now += 1;
    cache.write(`vod.cat${i}`, movies(1500, `Catégorie ${i} – titre`));
    expect(cache.size()).toBeLessThanOrEqual(CACHE_BUDGET_BYTES);
  }
  // The newest entries survive; the oldest were evicted first.
  expect(cache.read("vod.cat19")?.stored).toBe(true);
  expect(cache.read("vod")).toMatchObject({
    stored: false,
    data: movies(3001),
  });
});

test("the budget counts UTF-8 bytes, not characters", () => {
  const { cache } = setup();
  const wide = movies(1, "é".repeat(CACHE_BUDGET_BYTES / 2));
  expect(cache.write("wide", wide)).toBe(false);
  expect(cache.read("wide")).toMatchObject({
    stored: false,
    fresh: true,
    data: wide,
  });
  expect(cache.size()).toBe(0);
});

test("under storage pressure the cache evicts itself, never other records", () => {
  const { storage, cache, clock } = setup();
  storage.setItem(scopeKey(SCOPE, "history"), "x".repeat(1000));
  cache.write("old", movies(50));
  clock.now += 1;
  storage.quota = storage.data.get(scopeKey(SCOPE, "cache.old"))!.length + 1500;
  expect(cache.write("new", movies(50))).toBe(true);
  expect(storage.getItem(scopeKey(SCOPE, "cache.old"))).toBeNull();
  expect(storage.getItem(scopeKey(SCOPE, "history"))).toHaveLength(1000);

  storage.failWrites = true;
  expect(cache.write("new", movies(60))).toBe(false);
  expect(cache.read("new")).toMatchObject({ stored: false, data: movies(60) });
  expect(storage.getItem(scopeKey(SCOPE, "cache.new"))).toBeNull();
  expect(storage.getItem(scopeKey(SCOPE, "history"))).toHaveLength(1000);
});

test("scopes are isolated and clear removes only this scope's cache", () => {
  const { storage, cache, clock } = setup();
  const other = new CatalogCache(storage, OTHER, () => clock.now);
  cache.write("vod", movies(2));
  other.write("vod", movies(5));
  storage.setItem(scopeKey(SCOPE, "favorites"), "[]");
  expect(
    new CatalogCache(storage, OTHER, () => clock.now).read("vod")?.data.items,
  ).toHaveLength(5);

  cache.clear();
  expect(cache.read("vod")).toBeNull();
  expect(storage.getItem(scopeKey(SCOPE, "favorites"))).toBe("[]");
  expect(other.read("vod")?.data.items).toHaveLength(5);
});

test("entry names cannot escape the cache prefix", () => {
  const { cache } = setup();
  expect(() => cache.write("../account", movies(1))).toThrow();
});

test("storage read failures become a miss or a memory fallback", () => {
  const { storage, cache } = setup();
  cache.write("other", movies(1));
  const fresh = new CatalogCache(storage, SCOPE);
  storage.getItem = () => {
    throw new Error("read failed");
  };
  expect(fresh.read("vod")).toBeNull();
  expect(fresh.write("vod", movies(2))).toBe(false);
  expect(fresh.read("vod")).toMatchObject({ stored: false, data: movies(2) });
});

test("a removal that does not stick is not counted, so the budget still holds", () => {
  const { storage, cache, clock } = setup();
  const big = movies(12000);
  expect(cache.write("one", big)).toBe(true);
  storage.removeItem = () => {};
  clock.now += 1;
  expect(cache.write("two", big)).toBe(false);
  expect(cache.size()).toBeLessThanOrEqual(CACHE_BUDGET_BYTES);
  expect(cache.read("two")).toMatchObject({ stored: false, data: big });
});

test("only list fields are persisted, never detail data such as subtitle addresses", () => {
  const { storage, cache } = setup();
  const detail = {
    id: "15",
    name: "Film",
    plot: "Résumé",
    textSources: {
      status: "listed",
      eligible: [
        {
          language: "fr",
          format: "srt",
          url: "https://subs.example.invalid/x.srt",
        },
      ],
      ineligible: 0,
    },
  };
  cache.write("vod", {
    items: [detail],
    omitted: 0,
  } as unknown as Listing<Movie>);
  const raw = storage.getItem(scopeKey(SCOPE, "cache.vod")) ?? "";
  expect(raw).not.toContain("subs.example.invalid");
  expect(raw).not.toContain("plot");
  expect(JSON.parse(raw).data).toEqual({
    items: [{ id: "15", name: "Film" }],
    omitted: 0,
  });
});
