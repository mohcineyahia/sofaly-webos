import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  FAKE_ACCOUNTS,
  startFakeXtream,
  type FakeXtream,
} from "../../scripts/fake-xtream.mjs";
import type { Account } from "../api/xtream";
import { CatalogCache, CACHE_TTL_MS } from "./cache";
import { Library } from "./library";
import { MemoryStorage } from "./memory-storage";

let fake: FakeXtream;
let a: Account;
let large: Account;

beforeAll(async () => {
  fake = await startFakeXtream();
  a = { server: fake.origin, ...FAKE_ACCOUNTS.a };
  large = { server: fake.origin, ...FAKE_ACCOUNTS.large };
});
afterEach(() => fake.override());
afterAll(() => fake.close());

function setup(account = a) {
  let now = 1_000_000;
  const clock = {
    advance: (ms: number) => (now += ms),
    now: () => now,
  };
  const storage = new MemoryStorage();
  const cache = new CatalogCache(storage, "0123456789abcdef", clock.now);
  const calls = vi.fn(fetch);
  const library = new Library(account, cache, { fetch: calls });
  return { library, cache, calls, clock, storage };
}

test("a fresh cache serves the section without any request", async () => {
  const { library, calls } = setup();
  const first = await library.load("movies");
  expect(first.titles.items.map((movie) => movie.id)).toEqual(["15", "007"]);
  expect(first.categories?.items).toHaveLength(2);
  expect(first).toMatchObject({
    fresh: true,
    stored: true,
    refreshError: null,
  });
  expect(calls).toHaveBeenCalledTimes(2);

  const again = await library.load("movies");
  expect(again.titles).toEqual(first.titles);
  expect(calls).toHaveBeenCalledTimes(2);

  await library.load("movies", { refresh: true });
  expect(calls).toHaveBeenCalledTimes(4);
});

test("a stale cache is refreshed, and kept with the error when the refresh fails", async () => {
  const { library, calls, clock } = setup();
  await library.load("series");
  clock.advance(CACHE_TTL_MS + 1);

  fake.override("get_series", { status: 503 });
  const kept = await library.load("series");
  expect(calls).toHaveBeenCalledTimes(4);
  expect(kept.fresh).toBe(false);
  expect(kept.titles.items.map((series) => series.id)).toEqual(["2"]);
  expect(kept.refreshError?.kind).toBe("unavailable");

  fake.override();
  const refreshed = await library.load("series");
  expect(refreshed).toMatchObject({ fresh: true, refreshError: null });
});

test("a refusal is never hidden behind cached titles", async () => {
  const { library, clock } = setup();
  await library.load("movies");
  clock.advance(CACHE_TTL_MS + 1);
  fake.override("get_vod_streams", { status: 403 });
  await expect(library.load("movies")).rejects.toMatchObject({
    kind: "refused",
  });
});

test("without categories, All stays reachable", async () => {
  const { library } = setup();
  fake.override("get_vod_categories", { status: 500 });
  const shelf = await library.load("movies");
  expect(shelf.categories).toBeNull();
  expect(library.titlesIn(shelf, null)).toHaveLength(2);
});

test("category fallback replaces a cached empty full list and persists its coverage", async () => {
  const { library, cache, storage, calls, clock } = setup();
  cache.write("movies.titles", { items: [], omitted: 0 });
  cache.write("movies.categories", {
    items: [
      { id: "01", name: "Films A" },
      { id: "2", name: "Documentaires A" },
    ],
    omitted: 0,
  });
  fake.override("get_vod_streams", (id) => {
    if (id === null) return { body: [] };
    return {
      body: [
        {
          stream_id: "015",
          name: "Éclipse boréale",
          container_extension: "mkv",
        },
      ],
    };
  });
  const loaded = await library.load("movies");
  expect(loaded.titles.categoryOnly).toBe(true);
  expect(loaded.titles.items).toMatchObject([
    { id: "015", categoryIds: ["01", "2"] },
  ]);
  expect(calls).toHaveBeenCalledTimes(4);
  const restarted = new Library(
    a,
    new CatalogCache(storage, "0123456789abcdef", clock.now),
    { fetch: calls },
  );
  expect((await restarted.load("movies")).titles).toEqual(loaded.titles);
  expect(calls).toHaveBeenCalledTimes(4);
});

test("a refusal from a category fallback is not hidden by another category", async () => {
  const { library, storage } = setup();
  fake.override("get_vod_streams", (id) =>
    id === null ? { body: [] } : id === "2" ? { status: 403 } : undefined,
  );
  await expect(library.load("movies")).rejects.toMatchObject({
    kind: "refused",
  });
  expect(storage.length).toBe(0);
});

test("category responses cannot restore a reference quarantined in another category", async () => {
  const { library } = setup();
  fake.override("get_vod_streams", (id) => ({
    body:
      id === null
        ? []
        : id === "01"
          ? [
              { stream_id: "015", name: "One" },
              { stream_id: "015", name: "Two" },
            ]
          : [
              { stream_id: "015", name: "One" },
              { stream_id: "016", name: "Separate title" },
            ],
  }));
  const shelf = await library.load("movies");
  expect(shelf.titles.items.map((title) => title.id)).toEqual(["016"]);
  expect(shelf.titles.omitted).toBe(3);
  expect(shelf.titles.categoryOnly).toBe(true);

  fake.override("get_vod_streams", (id) => ({
    body:
      id === null
        ? []
        : id === "01"
          ? [{ stream_id: "016", name: "One" }]
          : [{ stream_id: "016", name: "Two" }],
  }));
  const kept = await library.load("movies", { refresh: true });
  expect(kept.refreshError?.kind).toBe("invalid");
  expect(kept.titles.items).toEqual([]);
  expect(kept.fresh).toBe(false);
  const uncached = await setup().library.load("movies");
  expect(uncached).toMatchObject({
    refreshError: { kind: "invalid" },
    titles: { items: [] },
    stored: false,
  });
});

test("reopening after a partial refresh never restores a quarantined cached title", async () => {
  const { library, storage, clock, calls } = setup();
  const first = await library.load("movies");
  clock.advance(1000);
  fake.override("get_vod_streams", (id) =>
    id === null
      ? { body: [] }
      : id === "01"
        ? {
            body: [
              { stream_id: "15", name: "One" },
              { stream_id: "15", name: "Two" },
              { stream_id: "16", name: "Separate title" },
            ],
          }
        : { status: 503 },
  );
  const partial = await library.load("movies", { refresh: true });
  expect(partial.categoryError?.kind).toBe("unavailable");
  expect(partial.titles.items.map((title) => title.id)).toEqual(["007"]);
  expect(partial.fresh).toBe(false);
  expect(partial.savedAt).toBe(first.savedAt);
  expect(partial.titles.omitted).toBe(first.titles.omitted + 1);

  fake.override("get_vod_streams", { status: 503 });
  const restarted = new Library(
    a,
    new CatalogCache(storage, "0123456789abcdef", clock.now),
    { fetch: calls },
  );
  const reopened = await restarted.load("movies");
  expect(reopened.titles.items.map((title) => title.id)).toEqual(["007"]);
  expect(reopened.refreshError?.kind).toBe("unavailable");
  expect(reopened.fresh).toBe(false);
});

test("only the latest load of a section settles and writes the cache", async () => {
  const { library, cache } = setup();
  fake.override("get_vod_streams", {
    delayMs: 200,
    body: [{ stream_id: 99, name: "Réponse tardive" }],
  });
  const before = fake.received("get_vod_streams");
  const late = expect(library.load("movies")).rejects.toMatchObject({
    kind: "canceled",
  });
  // The delayed reply is in flight before the newer load starts.
  await vi.waitFor(() =>
    expect(fake.received("get_vod_streams")).toBe(before + 1),
  );
  fake.override();
  const latest = await library.load("movies");
  await late;
  expect(latest.titles.items.map((movie) => movie.id)).toEqual(["15", "007"]);
  expect(
    cache.read<typeof latest.titles>("movies.titles")?.data.items,
  ).toHaveLength(2);
});

test("a canceled or closed load changes nothing", async () => {
  const { library, storage } = setup();
  fake.override("get_vod_streams", { delayMs: 200 });
  const controller = new AbortController();
  const canceled = library.load("movies", { signal: controller.signal });
  controller.abort();
  await expect(canceled).rejects.toMatchObject({ kind: "canceled" });

  const closing = library.load("movies");
  library.close();
  await expect(closing).rejects.toMatchObject({ kind: "canceled" });
  expect(
    [...storage.data.keys()].some((key) => key.endsWith("movies.titles")),
  ).toBe(false);
});

test("the 3,001-title fixture filters categories from All", async () => {
  const { library } = setup(large);
  const shelf = await library.load("movies");
  expect(library.titlesIn(shelf, null)).toHaveLength(3001);
  const first = library.titlesIn(shelf, "1");
  expect(first).toHaveLength(101);
  expect(first.every((movie) => movie.categoryIds.includes("1"))).toBe(true);
});

test("details are fetched on demand and never cached", async () => {
  const { library, storage } = setup();
  const movie = await library.movieDetails("15");
  expect(movie.name).toBe("Titre commun");
  const series = await library.seriesDetails("2");
  expect(series.seasons.map((season) => season.number)).toEqual([0, 1, 2, 3]);
  expect(storage.length).toBe(0);
});

test("a newer load stops a superseded request at once, even from the cache", async () => {
  const { library } = setup();
  await library.load("movies");
  fake.override("get_vod_streams", { delayMs: 5_000 });
  const started = Date.now();
  const late = expect(
    library.load("movies", { refresh: true }),
  ).rejects.toMatchObject({ kind: "canceled" });
  await library.load("movies");
  await late;
  expect(Date.now() - started).toBeLessThan(2_000);
});

test("a refusal from the category action is not hidden by usable titles", async () => {
  const { library, storage } = setup();
  fake.override("get_vod_categories", { status: 403 });
  await expect(library.load("movies")).rejects.toMatchObject({
    kind: "refused",
  });
  expect(storage.length).toBe(0);
});

test("the fallback shelf reports titles evicted during the refresh", async () => {
  const { library, storage, clock } = setup();
  await library.load("movies");
  clock.advance(CACHE_TTL_MS + 1);
  storage.failWrites = true;
  fake.override("get_vod_streams", { status: 503 });
  const kept = await library.load("movies");
  expect(kept.refreshError?.kind).toBe("unavailable");
  expect(kept.stored).toBe(false);
});

test("a memory-only storage never reports the catalog as stored", async () => {
  const { cache } = setup();
  const library = new Library(a, cache, {}, false);
  expect((await library.load("movies")).stored).toBe(false);
});
