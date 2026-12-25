// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";
import { splitName } from "./names";
import { posterTile } from "./tile";

test("leading provider tags become a badge and the title stays whole", () => {
  expect(splitName("|FR| Drame")).toEqual({ tags: "FR", title: "Drame" });
  expect(splitName("[4K] |EN| Night Train")).toEqual({
    tags: "4K EN",
    title: "Night Train",
  });
  expect(splitName("FR - Le Voyage")).toEqual({
    tags: "FR",
    title: "Le Voyage",
  });
  expect(splitName("2001: L'odyssée")).toEqual({
    tags: "",
    title: "2001: L'odyssée",
  });
  expect(splitName("  Sans tag ")).toEqual({ tags: "", title: "Sans tag" });
});

test("only an overflowing, focused poster title starts its marquee", () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
  const tile = posterTile(
    {
      id: "1",
      name: "Un très long titre de film",
      categoryIds: [],
      extension: "mkv",
      poster: null,
    },
    new Set(),
    () => {},
  );
  const label = tile.querySelector<HTMLElement>(".tile-label")!;
  Object.defineProperties(label, {
    clientWidth: { configurable: true, value: 200 },
    scrollWidth: { configurable: true, value: 500 },
  });
  document.body.append(tile);

  tile.focus();
  vi.advanceTimersByTime(999);
  expect(label.classList.contains("is-marquee")).toBe(false);
  vi.advanceTimersByTime(1);
  expect(label.classList.contains("is-marquee")).toBe(true);
  expect(label.style.getPropertyValue("--marquee-distance")).toBe("300px");

  tile.blur();
  expect(label.classList.contains("is-marquee")).toBe(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("an overflowing poster title stays ellipsized for reduced motion", () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true })),
  );
  const tile = posterTile(
    {
      id: "2",
      name: "Un autre titre trop long",
      categoryIds: [],
      extension: "mkv",
      poster: null,
    },
    new Set(),
    () => {},
  );
  const label = tile.querySelector<HTMLElement>(".tile-label")!;
  Object.defineProperties(label, {
    clientWidth: { configurable: true, value: 200 },
    scrollWidth: { configurable: true, value: 450 },
  });
  document.body.append(tile);
  tile.focus();
  vi.advanceTimersByTime(1000);
  expect(label.classList.contains("is-marquee")).toBe(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a poster title without overflow never starts marquee", () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
  const tile = posterTile(
    {
      id: "3",
      name: "Court",
      categoryIds: [],
      extension: "mkv",
      poster: null,
    },
    new Set(),
    () => {},
  );
  const label = tile.querySelector<HTMLElement>(".tile-label")!;
  Object.defineProperties(label, {
    clientWidth: { configurable: true, value: 200 },
    scrollWidth: { configurable: true, value: 200 },
  });
  document.body.append(tile);
  tile.focus();
  vi.advanceTimersByTime(1000);
  expect(label.classList.contains("is-marquee")).toBe(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a poster that fails to load keeps its watched progress", () => {
  const missing = new Set<string>();
  const tile = posterTile(
    {
      id: "1",
      name: "Titre",
      categoryIds: [],
      extension: "mkv",
      poster: "https://example.invalid/poster.jpg",
    },
    missing,
    () => {},
    undefined,
    0.4,
  );
  tile.querySelector("img")!.dispatchEvent(new Event("error"));
  expect(tile.querySelector(".poster-placeholder")?.textContent).toBe("Titre");
  expect(
    tile.querySelector<HTMLElement>(".poster .watch-progress-fill")?.style
      .width,
  ).toBe("40%");
});
