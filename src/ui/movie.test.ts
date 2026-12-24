// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Movie } from "../api/catalog";
import { detailView } from "./detail";
import { detailFixture, expectFocus, openFromPoster } from "./detail-fixture";
import { movieDetail } from "./movie";
import { runtime } from "./time";

const movie: Movie = {
  id: "15",
  name: "Titre commun",
  categoryIds: [],
  extension: "mkv",
  poster: null,
};

let fixture: Awaited<ReturnType<typeof detailFixture>>;
beforeEach(async () => (fixture = await detailFixture()));
afterEach(() => fixture.fake.close());

test("a running time reads in hours and minutes from one hour", () => {
  expect([42, 60, 45 * 60 + 59, 3600, 3660, 9000, 9059].map(runtime)).toEqual([
    "42 s",
    "1 min",
    "45 min",
    "1 h",
    "1 h 01",
    "2 h 30",
    "2 h 30",
  ]);
});

test("confirmed details supply a missing format and Back restores Play then the same poster", async () => {
  const { app, fake } = fixture;
  const title = "Un très long titre synthétique ".repeat(6).trim();
  const art = `${fake.origin}/synthetic.jpg`;
  const backdrop = `${fake.origin}/synthetic-backdrop.jpg`;
  fake.override("get_vod_info", {
    body: {
      info: {
        release_date: "2020-01-02",
        duration_secs: 5400,
        plot: "Synopsis synthétique.",
        movie_image: art,
        backdrop_path: [backdrop],
      },
      movie_data: { stream_id: "15", name: title, container_extension: "mp4" },
    },
  });
  const detail = movieDetail(app, { ...movie, name: title, extension: null });
  const poster = openFromPoster(app, detail);

  await expectFocus("Lire");
  const play = document.activeElement;
  expect(detail.element.querySelector("h1")?.textContent).toBe(title);
  expect(detail.element.textContent).toContain("2020 · 1 h 30");
  expect(detail.element.textContent).toContain("Synopsis synthétique.");
  expect(
    detail.element.querySelector(".detail-poster img")?.getAttribute("src"),
  ).toBe(art);
  expect(
    detail.element.querySelector(".detail-backdrop img")?.getAttribute("src"),
  ).toBe(backdrop);
  app.stack.handleKey("ok");
  expect(app.stack.top?.element.querySelector("h1")?.textContent).toBe(title);
  expect(app.stack.top?.element.querySelector("video")?.src).toMatch(
    /\/movie\/[^/]+\/[^/]+\/15\.mp4$/,
  );
  app.stack.handleKey("back");
  expect(document.activeElement).toBe(play);
  app.stack.handleKey("back");
  expect(document.activeElement).toBe(poster);
});

test("a poster alone is never stretched into the backdrop", async () => {
  const { app, fake } = fixture;
  const art = `${fake.origin}/synthetic.jpg`;
  fake.override("get_vod_info", {
    body: { info: { movie_image: art, backdrop_path: [art] } },
  });
  const detail = movieDetail(app, movie);
  openFromPoster(app, detail);
  await expectFocus("Lire");
  expect(
    detail.element.querySelector(".detail-poster img")?.getAttribute("src"),
  ).toBe(art);
  expect(detail.element.querySelector(".detail-backdrop img")).toBeNull();
  app.stack.handleKey("back");
});

test("a rejected favorite save leaves the visible state unchanged", async () => {
  const { app } = fixture;
  const detail = movieDetail(app, movie);
  openFromPoster(app, detail);
  await expectFocus("Lire");
  const play = document.activeElement;
  app.stack.handleKey("up");
  const favorite = document.activeElement;
  expect(favorite?.textContent).toBe("Favori");
  app.stack.handleKey("ok");
  expect(favorite?.getAttribute("aria-pressed")).toBe("true");
  vi.spyOn(app.storage, "setItem").mockImplementationOnce(() => {
    throw new DOMException("denied", "QuotaExceededError");
  });
  app.stack.handleKey("ok");
  expect(favorite?.getAttribute("aria-pressed")).toBe("true");
  expect(
    detail.element.querySelector(".detail-user-action [role=status]")
      ?.textContent,
  ).toBe("Impossible de modifier les favoris.");
  app.stack.handleKey("down");
  expect(document.activeElement).toBe(play);
});

test("a detail closed before its ambient light settles loads no more artwork", () => {
  vi.useFakeTimers();
  const src = vi.spyOn(HTMLImageElement.prototype, "src", "set");
  try {
    const view = detailView("Film", "Titre commun");
    view.artwork("https://art.invalid/poster.jpg");
    expect(src).toHaveBeenCalledOnce();
    view.dispose();
    vi.advanceTimersByTime(500);
    expect(src).toHaveBeenCalledOnce();
  } finally {
    src.mockRestore();
    vi.useRealTimers();
  }
});

test("provider tags in the title read as a badge", async () => {
  const { app, fake } = fixture;
  fake.override("get_vod_info", { body: [] });
  const detail = movieDetail(app, { ...movie, name: "|FR| Titre commun" });
  openFromPoster(app, detail);
  await expectFocus("Lire");
  const heading = detail.element.querySelector("h1");
  expect(heading?.querySelector(".name-tag")?.textContent).toBe("FR");
  expect(heading?.lastChild?.textContent).toBe(" Titre commun");
  app.stack.handleKey("back");
});

test("a failed detail alone does not block the unambiguous list target", async () => {
  const { app, fake } = fixture;
  fake.override("get_vod_info", { body: [] });
  const detail = movieDetail(app, movie);
  openFromPoster(app, detail);
  await expectFocus("Lire");
  expect(detail.element.textContent).toContain("indisponibles");
  app.stack.handleKey("ok");
  expect(app.stack.top?.element.querySelector("h1")?.textContent).toBe(
    movie.name,
  );
  app.stack.handleKey("back");
});

test("display-only details retain the year and still reject a conflicting name", async () => {
  const { app, fake } = fixture;
  fake.override("get_vod_info", { body: { info: { year: 2020 } } });
  const detail = movieDetail(app, movie);
  openFromPoster(app, detail);
  await expectFocus("Lire");
  expect(detail.element.textContent).toContain("2020");
  app.stack.handleKey("back");

  fake.override("get_vod_info", { body: { info: { name: "Un autre film" } } });
  const conflict = movieDetail(app, movie);
  app.stack.push(conflict);
  await expectFocus("Retour");
  expect(conflict.element.querySelector("h1")?.textContent).toBe(movie.name);
});

test("a recoverable failure without a list format retries the same target", async () => {
  const { app, fake } = fixture;
  fake.override("get_vod_info", { body: [] });
  const detail = movieDetail(app, { ...movie, extension: null });
  openFromPoster(app, detail);
  await expectFocus("Réessayer");
  fake.override();
  app.stack.handleKey("ok");
  expect(document.activeElement?.textContent).toBe("Annuler");
  await expectFocus("Lire");
  expect(detail.element.querySelector("h1")?.textContent).toBe(movie.name);
});

test.each([
  [
    "another reference with the same title",
    { stream_id: "015", container_extension: "mkv" },
    "mkv",
  ],
  [
    "a conflicting extension",
    { stream_id: "15", container_extension: "mp4" },
    "mkv",
  ],
  ["an unconfirmed new format", { container_extension: "mp4" }, null],
  ["an unknown format", { stream_id: "15" }, null],
] as const)("Play is unavailable for %s", async (_case, data, extension) => {
  const { app, fake } = fixture;
  fake.override("get_vod_info", {
    body: {
      info: { plot: "Synopsis." },
      movie_data: { name: movie.name, ...data },
    },
  });
  const detail = movieDetail(app, { ...movie, extension });
  const poster = openFromPoster(app, detail);
  await expectFocus("Retour");
  app.stack.handleKey("ok");
  expect(app.stack.depth).toBe(1);
  expect(document.activeElement).toBe(poster);
});
