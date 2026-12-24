// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Movie, Series } from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { Kind, LoadOptions, Shelf } from "../store/library";
import type { App } from "./app";
import { home, type HomeOptions } from "./home";
import type { Key } from "./keys";
import { action, ScreenStack, type Screen } from "./stack";
import type { Title } from "./tile";

const NOW = new Date(2026, 11, 22, 20).getTime();

function movie(id: number, categoryIds: string[]): Movie {
  return {
    id: String(id),
    name: `Film ${id}`,
    categoryIds,
    extension: "mp4",
    poster: `https://art.invalid/movie-${id}.jpg`,
  };
}

function series(id: number, categoryIds: string[]): Series {
  return {
    id: String(id),
    name: `Série ${id}`,
    categoryIds,
    poster: `https://art.invalid/series-${id}.jpg`,
  };
}

function shelf<K extends Kind>(
  kind: K,
  categories: [string, string][],
  titles: Title[],
): Shelf<K> {
  return {
    kind,
    categories: {
      items: categories.map(([id, name]) => ({ id, name })),
      omitted: 0,
    },
    titles: { items: titles, omitted: 0 } as Shelf<K>["titles"],
    savedAt: NOW,
    fresh: true,
    stored: true,
    refreshError: null,
  };
}

const DRAMA = Array.from({ length: 35 }, (_, i) => movie(i + 1, ["1"]));
const MOVIES = shelf(
  "movies",
  [
    ["1", "|FR| Drame"],
    ["2", "Thriller"],
    ["3", "Vide"],
  ],
  [...DRAMA, movie(36, ["2"]), movie(37, ["2"])],
);
const SERIES = shelf(
  "series",
  [["10", "Policier"]],
  [series(1, ["10"]), series(2, ["10"]), series(3, ["10"])],
);

let app: App;
let loads: Record<Kind, (options?: LoadOptions) => Promise<Shelf<Kind>>>;
let library: { load: ReturnType<typeof vi.fn> };

beforeEach(() => {
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  loads = { movies: async () => MOVIES, series: async () => SERIES };
  library = {
    load: vi.fn((kind: Kind, options?: LoadOptions) => loads[kind](options)),
  };
  app = {
    stack: new ScreenStack(root),
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    version: "1.0.0",
    buildMark: undefined,
    account: null,
    restart() {},
    sessionRefused: vi.fn(),
    library: () => ({
      ...library,
      movieDetails: async (id: string) => ({
        id,
        identityConfirmed: true,
        name: null,
        year: "2019",
        plot: "Un résumé synthétique.",
        durationSeconds: 6_240,
        extension: "mp4",
        poster: null,
        backdrop: null,
        textSources: { status: "unknown" },
      }),
      seriesDetails: async (id: string) => ({
        id,
        name: null,
        plot: null,
        poster: null,
        backdrop: null,
        seasons: [{ number: 1, name: null, episodes: [] }],
        omittedEpisodes: 0,
      }),
    }),
  } as unknown as App;
});

afterEach(() => vi.useRealTimers());

function child(name: string): Screen {
  const element = document.createElement("section");
  element.append(action(name, () => {}));
  return {
    element,
    show: () => element.querySelector("button")?.focus(),
    handleKey: () => false,
  };
}

const focused = () => document.activeElement as HTMLElement;
const headings = () =>
  [...document.querySelectorAll(".row-heading")].map(
    (heading) => heading.textContent,
  );

async function start(options: HomeOptions = {}) {
  app.stack.push(home(app, { now: () => NOW, ...options }));
  // The lists arrive at once here, and Home then focuses its first line.
  await vi.waitFor(() =>
    expect(document.querySelector(".home-row")).not.toBeNull(),
  );
  return (...keys: Key[]) => keys.map((key) => app.stack.handleKey(key));
}

test("Home opens on the first poster of category rows, movies and series alternating", async () => {
  await start();
  expect(headings()).toEqual([
    "FR DrameFilms",
    "PolicierSéries",
    "ThrillerFilms",
  ]);
  expect(focused().textContent).toBe("Film 1");
  expect(document.querySelector(".home-header")?.textContent).toContain(
    "Version 1.0.0",
  );
});

test("Left and Right move along a row, Down and Up between rows, and each row keeps its poster", async () => {
  const press = await start();
  press("right", "right");
  expect(focused().textContent).toBe("Film 3");
  press("down");
  expect(focused().textContent).toBe("Série 1");
  press("up");
  expect(focused().textContent).toBe("Film 3");
  // Back climbs to the first row, then belongs to the platform.
  press("down");
  expect(press("back")).toEqual([true]);
  expect(focused().textContent).toBe("Film 3");
  expect(press("back", "up")).toEqual([false, false]);
  expect(app.stack.depth).toBe(1);
});

test("the focused row settles where the first one starts and the rows above it fade", async () => {
  const press = await start();
  const column = document.querySelector<HTMLElement>(".home-column")!;
  const above = () =>
    [...document.querySelectorAll(".home-row")].map((row) =>
      row.classList.contains("is-above"),
    );
  expect(column.style.transform).toBe("translateY(0px)");
  press("down", "down");
  expect(column.style.transform).toBe("translateY(-960px)");
  expect(above()).toEqual([true, true, false]);
  press("back");
  expect(column.style.transform).toBe("translateY(0px)");
  expect(above()).toEqual([false, false, false]);
});

test("a press builds only the rows on screen; the rows next to them follow after the slide", async () => {
  vi.useFakeTimers();
  const press = await start();
  const tiles = (index: number) =>
    document.querySelectorAll(".home-row")[index].querySelectorAll(".tile")
      .length;
  expect(tiles(2)).toBe(0);
  vi.advanceTimersByTime(600);
  expect(tiles(2)).toBeGreaterThan(0);
  // A passed row keeps its tiles while the column slides, then lets them go.
  press("down", "down");
  expect(tiles(0)).toBeGreaterThan(0);
  vi.advanceTimersByTime(600);
  expect(tiles(0)).toBe(0);
});

test("Left of a row's first poster opens the menu on Accueil, and Right comes back", async () => {
  const openSection = vi.fn((_app: App, kind: string) => child(kind));
  const press = await start({ openSection });
  press("left");
  expect(focused().textContent).toBe("Accueil");
  expect(focused().getAttribute("aria-current")).toBe("page");
  press("right");
  expect(focused().textContent).toBe("Film 1");
  press("left", "down", "ok");
  expect(openSection).toHaveBeenCalledWith(app, "movies", undefined);
  press("back");
  expect(focused().textContent).toBe("Films");
  // Back closes the menu onto the row, then is the platform's on the first row.
  expect(press("back")).toEqual([true]);
  expect(focused().textContent).toBe("Film 1");
  expect(press("back")).toEqual([false]);
});

test("OK opens the focused poster, and a row's last tile opens its whole category", async () => {
  const open = vi.fn((_kind: Kind, title: Title) => child(title.name ?? ""));
  const openSection = vi.fn((_app: App, kind: string) => child(kind));
  const press = await start({ open, openSection });
  press("right", "ok");
  expect(open).toHaveBeenCalledWith(
    "movies",
    expect.objectContaining({ id: "2" }),
  );
  press("back");
  expect(focused().textContent).toBe("Film 2");
  press("down", "down", "right", "right");
  expect(focused().textContent).toBe("Tout voir2 titres");
  press("ok");
  expect(openSection).toHaveBeenCalledWith(app, "movies", "2");
});

test("a long row shows thirty posters then Tout voir, keeping only the tiles near the focus", async () => {
  const press = await start();
  const tiles = () =>
    document.querySelector(".home-row")!.querySelectorAll(".tile").length;
  expect(tiles()).toBeLessThanOrEqual(10);
  press(...Array<Key>(30).fill("right"));
  expect(focused().textContent).toBe("Tout voir35 titres");
  expect(press("right")).toEqual([false]);
  expect(tiles()).toBeLessThanOrEqual(10);
});

test("native focus changes (Tab on a PC) update the remembered row and poster", async () => {
  const press = await start();
  press("right");
  // Focusing a passed poster natively redraws the row so it is visible again.
  const passed = document.querySelector<HTMLElement>(
    '.home-row .tile[data-index="0"]',
  )!;
  expect(passed.classList.contains("is-past")).toBe(true);
  passed.focus();
  expect(passed.classList.contains("is-past")).toBe(false);
  document
    .querySelectorAll(".home-row")[1]
    .querySelector<HTMLElement>(".tile")!
    .focus();
  press("right");
  expect(focused().textContent).toBe("Série 2");
  press("up");
  expect(focused().textContent).toBe("Film 1");
});

test("the viewer's own rows come first and only when they hold titles", async () => {
  await start({
    personal: () => [
      {
        label: "Reprendre",
        titles: [{ kind: "series", title: SERIES.titles.items[0] }],
      },
      { label: "Favoris", titles: [] },
    ],
  });
  expect(headings()[0]).toBe("Reprendre");
  expect(headings()).not.toContain("Favoris");
});

test("returning to Home keeps every row's place, telling a movie from a series with the same ID", async () => {
  const openAccount = vi.fn(() => child("Compte"));
  const press = await start({
    openAccount,
    personal: () => [
      {
        label: "Reprendre",
        titles: [
          { kind: "movies", title: movie(7, []) },
          { kind: "series", title: series(7, []) },
        ],
      },
    ],
  });
  press("down", "right", "right", "up", "right");
  expect(focused().textContent).toBe("Série 7");
  app.stack.push(openAccount());
  press("back");
  expect(focused().textContent).toBe("Série 7");
  press("down");
  expect(focused().textContent).toBe("Film 3");
});

test("a refresh that fails over the kept list shows the notice, and a later reload clears it", async () => {
  loads.movies = async () => ({
    ...MOVIES,
    savedAt: NOW - 25 * 3_600_000,
    refreshError: new XtreamError("unavailable"),
  });
  const openAccount = vi.fn(() => child("Compte"));
  const press = await start({ openAccount });
  expect(headings()).toContain("FR DrameFilms");
  expect(document.querySelector(".home-notice")?.textContent).toContain(
    "Films",
  );
  // The quiet reload brings the same titles under new names.
  loads.movies = async () => ({
    ...MOVIES,
    titles: {
      ...MOVIES.titles,
      items: MOVIES.titles.items.map((title) => ({
        ...title,
        name: `Nouveau ${title.id}`,
      })),
    },
  });
  app.stack.push(openAccount());
  press("back");
  await vi.waitFor(() =>
    expect(document.querySelector(".home-notice")).toBeNull(),
  );
  expect(document.querySelector(".home-row .tile")?.textContent).toBe(
    "Nouveau 1",
  );
});

test("a failed section leaves the other's rows with a retry, and Retry restores it", async () => {
  loads.series = async () => {
    throw new XtreamError("timeout");
  };
  const press = await start();
  expect(headings()).toEqual(["FR DrameFilms", "ThrillerFilms"]);
  expect(focused().textContent).toBe("Réessayer");
  expect(document.querySelector(".home-notice")?.textContent).toContain(
    "Séries",
  );
  // Retry keeps the rows on screen and their places.
  press("down", "right", "right", "up");
  loads.series = async () => SERIES;
  press("ok");
  expect(headings()).toContain("FR DrameFilms");
  await vi.waitFor(() => expect(headings()).toContain("PolicierSéries"));
  expect(focused().textContent).toBe("Film 3");
  expect(library.load).toHaveBeenLastCalledWith(
    "series",
    expect.objectContaining({ refresh: true }),
  );
});

test("a reload interrupted by another screen keeps the rows and their places", async () => {
  loads.series = async () => ({ ...SERIES, savedAt: NOW - 25 * 3_600_000 });
  const openAccount = vi.fn(() => child("Compte"));
  const press = await start({ openAccount });
  press("right", "right");
  expect(focused().textContent).toBe("Film 3");
  // Returning reloads the stale list quietly; another screen's request interrupts it.
  let interrupt = true;
  loads.movies = async () => {
    if (!interrupt) return MOVIES;
    interrupt = false;
    throw new XtreamError("canceled");
  };
  loads.series = async () => SERIES;
  library.load.mockClear();
  app.stack.push(openAccount());
  press("back");
  await vi.waitFor(() => expect(library.load).toHaveBeenCalledTimes(4));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(headings()).toContain("PolicierSéries");
  expect(focused().textContent).toBe("Film 3");
});

test("a refusal ends the session at once and stops the other request", async () => {
  let other: AbortSignal | undefined;
  loads.movies = (options) => {
    other = options?.signal;
    return new Promise(() => {});
  };
  loads.series = async () => {
    throw new XtreamError("refused");
  };
  app.stack.push(home(app, { now: () => NOW }));
  await vi.waitFor(() => expect(app.sessionRefused).toHaveBeenCalledOnce());
  expect(other?.aborted).toBe(true);
});

test("categories left out of an arrived list earn the notice and Retry", async () => {
  loads.movies = async () => ({
    ...MOVIES,
    categoryError: new XtreamError("unavailable"),
  });
  await start();
  expect(headings()).toContain("FR DrameFilms");
  expect(document.querySelector(".home-notice")?.textContent).toContain(
    "Films : certaines catégories n’ont pas pu être chargées.",
  );
});

test("the All row's Tout voir opens the section on All", async () => {
  loads.series = async () => ({ ...SERIES, categories: null });
  const openSection = vi.fn((_app: App, kind: string) => child(kind));
  const press = await start({ openSection });
  expect(headings()).toEqual([
    "FR DrameFilms",
    "Toutes les séries",
    "ThrillerFilms",
  ]);
  press("down", "right", "right", "right");
  expect(focused().textContent).toBe("Tout voir3 titres");
  press("ok");
  expect(openSection).toHaveBeenCalledWith(app, "series", null);
});

test("titles outside every listed category still get the All row", async () => {
  loads.series = async () => ({
    ...SERIES,
    titles: {
      ...SERIES.titles,
      items: SERIES.titles.items.map((title) => ({
        ...title,
        categoryIds: ["99"],
      })),
    },
  });
  await start();
  expect(headings()).toEqual([
    "FR DrameFilms",
    "Toutes les séries",
    "ThrillerFilms",
  ]);
});

test("when both sections fail Home offers Retry, and a refusal ends the session", async () => {
  loads.movies = loads.series = async () => {
    throw new XtreamError("unavailable");
  };
  app.stack.push(home(app, { now: () => NOW }));
  await vi.waitFor(() => expect(focused().textContent).toBe("Réessayer"));

  loads.movies = async () => {
    throw new XtreamError("refused");
  };
  app.stack.handleKey("ok");
  await vi.waitFor(() => expect(app.sessionRefused).toHaveBeenCalledOnce());
});

test("lists older than a day are reloaded in place when Home is shown again", async () => {
  loads.movies = async () => ({ ...MOVIES, savedAt: NOW - 25 * 3_600_000 });
  const openAccount = vi.fn(() => child("Compte"));
  const press = await start({ openAccount });
  library.load.mockClear();
  app.stack.push(openAccount());
  press("back");
  expect(focused().textContent).toBe("Film 1");
  expect(library.load).toHaveBeenCalledWith(
    "movies",
    expect.objectContaining({ refresh: true }),
  );
});

test("Tout voir keeps the focus when its category grows during a reload", async () => {
  loads.movies = async () => ({ ...MOVIES, savedAt: NOW - 25 * 3_600_000 });
  const openAccount = vi.fn(() => child("Compte"));
  const press = await start({ openAccount });
  press("down", "down", "right", "right");
  expect(focused().textContent).toBe("Tout voir2 titres");
  loads.movies = async () => ({
    ...MOVIES,
    titles: {
      ...MOVIES.titles,
      items: [...MOVIES.titles.items, movie(38, ["2"])],
    },
  });
  app.stack.push(openAccount());
  press("back");
  await vi.waitFor(() =>
    expect(focused().textContent).toBe("Tout voir3 titres"),
  );
});

test("an unwired entry opens a placeholder that Back closes", async () => {
  const press = await start();
  press("left", "down", "ok");
  expect(document.querySelector(".home-placeholder h1")?.textContent).toBe(
    "Films",
  );
  press("ok");
  expect(app.stack.depth).toBe(1);
  expect(focused().textContent).toBe("Films");
});

test("Back from a section opened during the first load lands on its menu entry", async () => {
  let reject: ((error: unknown) => void) | undefined;
  loads.movies = () =>
    new Promise((_, fail) => {
      reject = fail;
    });
  const openSection = vi.fn((_app: App, kind: string) => child(kind));
  app.stack.push(home(app, { now: () => NOW, openSection }));
  await vi.waitFor(() => expect(focused().textContent).toBe("Annuler"));
  const press = (...keys: Key[]) => keys.map((key) => app.stack.handleKey(key));
  press("left", "down", "ok");
  expect(openSection).toHaveBeenCalledWith(app, "movies", undefined);
  // The section's own request replaces Home's.
  reject!(new XtreamError("canceled"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  press("back");
  expect(focused().textContent).toBe("Films");
});

test("tiles keep the row's order in the page after turning back", async () => {
  const press = await start();
  press("right", "right", "left");
  const order = [
    ...document
      .querySelector(".home-row")!
      .querySelectorAll<HTMLElement>(".tile"),
  ].map((tile) => Number(tile.dataset.index));
  expect(order[0]).toBe(0);
  expect(order).toEqual([...order].sort((a, b) => a - b));
});
