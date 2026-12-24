// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Series } from "../api/catalog";
import { detailFixture, expectFocus, openFromPoster } from "./detail-fixture";
import { seriesDetail } from "./series";

const series: Series = {
  id: "2",
  name: "Série A",
  categoryIds: [],
  poster: null,
};

let fixture: Awaited<ReturnType<typeof detailFixture>>;
beforeEach(async () => (fixture = await detailFixture()));
afterEach(async () => {
  vi.restoreAllMocks();
  await fixture.fake.close();
});

test("poster 2, season 2, episode 2: Back restores each control without wrapping or replaying", async () => {
  const { app } = fixture;
  const poster = openFromPoster(app, seriesDetail(app, series));
  const press = app.stack.handleKey.bind(app.stack);
  await expectFocus("Bonus");
  expect(press("left")).toBe(false);
  press("right");
  press("right");
  expect(document.activeElement?.textContent).toBe("Saison 2");
  const season = document.activeElement;
  expect(press("down")).toBe(false);
  press("ok");
  expect(document.activeElement?.textContent).toBe("Épisode 1 · Série A S2E1");
  press("up");
  expect(document.activeElement).toBe(season);
  press("down");
  press("down");
  expect(press("down")).toBe(false);
  expect(document.activeElement?.textContent).toBe("Épisode 2 · Série A S2E2");
  const episode = document.activeElement;
  expect(app.stack.depth).toBe(2);
  press("ok");
  expect(app.stack.top?.element.querySelector("h1")?.textContent).toBe(
    "Série A · Saison 2 · Épisode 2 · Série A S2E2",
  );
  expect(app.stack.top?.element.querySelector("video")?.src).toMatch(
    /\/series\/[^/]+\/[^/]+\/222\.mkv$/,
  );
  press("back");
  expect(document.activeElement).toBe(episode);
  press("back");
  expect(document.activeElement).toBe(season);
  press("ok");
  expect(document.activeElement?.textContent).toBe("Épisode 2 · Série A S2E2");
  press("back");
  press("back");
  expect(document.activeElement).toBe(poster);
});

test("the episode column scrolls itself one step at a time instead of letting the browser jump", async () => {
  const { app } = fixture;
  const detail = seriesDetail(app, series);
  openFromPoster(app, detail);
  await expectFocus("Bonus");
  const press = app.stack.handleKey.bind(app.stack);
  press("right");
  press("right");
  press("ok");
  const column = detail.element.querySelector<HTMLElement>(".detail-episodes")!;
  const rows = [...column.querySelectorAll<HTMLElement>(".action")];
  expect(rows).toHaveLength(2);
  let scrollTop = 0;
  const layout = (element: HTMLElement, values: Record<string, number>) => {
    for (const [name, value] of Object.entries(values))
      Object.defineProperty(element, name, { configurable: true, value });
  };
  layout(column, { clientHeight: 100, scrollHeight: 200 });
  Object.defineProperty(column, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => (scrollTop = value),
  });
  rows.forEach((row, i) =>
    layout(row, { offsetTop: i * 100, offsetHeight: 80 }),
  );
  const focus = vi.spyOn(rows[1], "focus");
  press("down");
  expect(document.activeElement).toBe(rows[1]);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(scrollTop).toBe(90);
  press("up");
  expect(scrollTop).toBe(0);
});
test("an explicitly empty season explains why Down stays on the strip", async () => {
  const { app } = fixture;
  const detail = seriesDetail(app, series);
  openFromPoster(app, detail);
  await expectFocus("Bonus");
  const press = app.stack.handleKey.bind(app.stack);
  for (let i = 0; i < 3; i++) press("right");
  expect(press("right")).toBe(false);
  const selected = document.activeElement;
  expect(selected?.textContent).toBe("Saison 3");
  press("ok");
  expect(detail.element.textContent).toContain("ne contient aucun épisode");
  expect(press("down")).toBe(false);
  expect(document.activeElement).toBe(selected);
});

test("a later season sent as an object keyed by index lists its episodes", async () => {
  const { app, fake } = fixture;
  fake.override("get_series_info", {
    body: {
      seasons: [{ season_number: 1 }, { season_number: 2 }],
      episodes: {
        "1": [{ id: "11", episode_num: 1, title: "Premier", season: 1 }],
        "2": { "1": { id: "21", episode_num: 1, title: "Retour", season: 2 } },
      },
    },
  });
  const detail = seriesDetail(app, series);
  openFromPoster(app, detail);
  const press = app.stack.handleKey.bind(app.stack);
  await expectFocus("Saison 1");
  press("right");
  press("ok");
  expect(document.activeElement?.textContent).toBe("Épisode 1 · Retour");
  expect(detail.element.textContent).not.toContain("est inconnue");
});

test("unknown lists and omitted episodes are disclosed separately, and unknown formats never play", async () => {
  const { app, fake } = fixture;
  fake.override("get_series_info", {
    body: {
      seasons: [{ season_number: 1 }, { season_number: 2 }],
      episodes: {
        2: [{ title: "No reference" }, { id: "0002", title: "Un épisode" }],
      },
    },
  });
  const detail = seriesDetail(app, series);
  openFromPoster(app, detail);
  const press = app.stack.handleKey.bind(app.stack);
  await expectFocus("Saison 1");
  press("ok");
  expect(detail.element.textContent).toContain("est inconnue");
  expect(detail.element.textContent).toContain("1 épisode écarté.");
  press("right");
  press("ok");
  expect(document.activeElement?.textContent).toBe("Un épisode");
  press("ok");
  expect(app.stack.top).toBe(detail);
  expect(detail.element.textContent).toContain(
    "format de cet épisode est inconnu",
  );
});

test("the favorite stop keeps the exact season and access to a clipped synopsis", async () => {
  const { app, fake } = fixture;
  fake.override("get_series_info", {
    body: {
      info: { plot: "Synopsis synthétique. ".repeat(120) },
      seasons: [{ season_number: 1 }],
    },
  });
  const detail = seriesDetail(app, series);
  const poster = openFromPoster(app, detail);
  const summary = detail.element.querySelector("header");
  if (!summary) throw new Error("Missing summary");
  Object.defineProperties(summary, {
    clientHeight: { value: 300 },
    scrollHeight: { value: 960 },
  });
  await expectFocus("Saison 1");
  const season = document.activeElement;
  const press = app.stack.handleKey.bind(app.stack);
  expect(press("up")).toBe(true);
  const favorite = document.activeElement;
  expect(favorite?.textContent).toBe("Favori");
  expect(detail.element.querySelector(".detail-summary-cue")?.textContent).toBe(
    "Haut : lire le résumé",
  );
  expect(press("up")).toBe(true);
  expect(document.activeElement).toBe(summary);
  expect(press("down")).toBe(true);
  expect(summary.scrollTop).toBeGreaterThan(0);
  expect(press("back")).toBe(true);
  expect(document.activeElement).toBe(favorite);
  expect(press("down")).toBe(true);
  expect(document.activeElement).toBe(season);
  press("back");
  expect(document.activeElement).toBe(poster);
});

test("moving focus directly from an episode to Favori leaves episode navigation", async () => {
  const { app } = fixture;
  const detail = seriesDetail(app, series);
  openFromPoster(app, detail);
  await expectFocus("Bonus");
  const press = app.stack.handleKey.bind(app.stack);
  press("up");
  press("down");
  press("right");
  press("right");
  const season = document.activeElement;
  press("ok");
  press("down");
  const episode = document.activeElement;
  expect(episode?.textContent).toContain("Épisode 2");

  const favorite =
    detail.element.querySelector<HTMLButtonElement>(".detail-favorite")!;
  const summary = detail.element.querySelector("header")!;
  Object.defineProperties(summary, {
    clientHeight: { value: 300 },
    scrollHeight: { value: 960 },
  });
  favorite.focus();
  press("up");
  expect(document.activeElement).toBe(summary);
  press("back");
  expect(document.activeElement).toBe(favorite);
  press("down");
  expect(document.activeElement).toBe(season);
  expect(app.stack.top).toBe(detail);
});

test("a reply arriving after Back cannot populate the dismissed series or steal focus", async () => {
  const { app } = fixture;
  const fetch = globalThis.fetch;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let replied = false;
  let signal: AbortSignal | null | undefined;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    signal = init?.signal;
    const response = await fetch(input, { ...init, signal: undefined });
    replied = true;
    await held;
    return response;
  });
  const detail = seriesDetail(app, series);
  const poster = openFromPoster(app, detail);
  await vi.waitFor(() => expect(replied).toBe(true));
  app.stack.handleKey("back");
  expect(signal?.aborted).toBe(true);
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(app.stack.depth).toBe(1);
  expect(document.activeElement).toBe(poster);
  expect(
    detail.element.querySelector(".detail-seasons")?.childElementCount,
  ).toBe(0);
});
