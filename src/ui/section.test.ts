// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  FAKE_ACCOUNTS,
  startFakeXtream,
  type FakeXtream,
} from "../../scripts/fake-xtream.mjs";
import { replaceAccount } from "../store/account";
import { saveFavorite } from "../store/favorites";
import { MemoryStorage } from "../store/memory-storage";
import type { App } from "./app";
import type { Key } from "./keys";
import { testLayer } from "./detail-fixture";
import { age, section, type SectionOptions } from "./section";
import type { Title } from "./tile";
import { startShell } from "./shell";

let fake: FakeXtream;
beforeAll(async () => {
  fake = await startFakeXtream();
});
afterEach(() => fake.override());
afterAll(() => fake.close());

async function open(
  account: keyof typeof FAKE_ACCOUNTS,
  onOpen?: (title: Title) => void,
  category?: string | null,
  extra: Partial<SectionOptions> = {},
) {
  const storage = new MemoryStorage();
  await replaceAccount(
    storage,
    { server: fake.origin, ...FAKE_ACCOUNTS[account] },
    {
      verify: async () => ({ status: "confirmed" }),
      confirm: async () => true,
    },
  );
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage,
  });
  const screen = section(app, "movies", {
    open: (title) => {
      onOpen?.(title);
      return testLayer(`Fiche : ${title.name ?? ""}`);
    },
    category,
    ...extra,
  });
  app.stack.push(screen);
  return { app, screen };
}

const focused = () => document.activeElement as HTMLElement;
const press = (app: App, ...keys: Key[]) =>
  keys.map((key) => app.stack.handleKey(key));
const footer = () =>
  document.querySelector(".section-footer")?.textContent?.replace(/\s/g, " ");
const focusedName = () => focused().querySelector(".tile-label")?.textContent;

test("loading focuses Cancel, then All with the coverage stated", async () => {
  const { app } = await open("large");
  expect(focused().textContent).toBe("Annuler");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  expect(focused().getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelector(".section-heading")?.textContent).toContain(
    "titres",
  );
  expect(document.querySelectorAll(".tile")).toHaveLength(12);

  press(app, "right", "down", "down", "right");
  expect(focused().dataset.index).toBe("13");
  // The focused title is named once, under its poster; the footer only counts.
  expect(focusedName()).toContain("Film synthétique 14");
  expect(footer()).toBe("14 sur 3 001");
  // Only the two visible rows are rendered.
  expect(document.querySelectorAll(".tile")).toHaveLength(12);

  // Up stops at the first row; Back opens the menu on the applied category.
  expect(press(app, "up", "up", "up")).toEqual([true, true, false]);
  expect(press(app, "back")).toEqual([true]);
  expect(focused().textContent).toBe("Tout");
  expect(document.querySelector(".section .rail")?.contains(focused())).toBe(
    true,
  );
  // Right from the menu restores the last focused poster.
  press(app, "right");
  expect(focused().dataset.index).toBe("1");
});

test("Home's All row opens All with focus on its first poster", async () => {
  const { app } = await open("large", undefined, null);
  await vi.waitFor(() => expect(focused().dataset.index).toBe("0"));
  press(app, "back");
  expect(focused().textContent).toBe("Tout");
  expect(focused().getAttribute("aria-pressed")).toBe("true");
});

test("the section's Favorites shows only its catalog matches and preserves rank on removal", async () => {
  const { app, screen } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  const scope = app.account!.scope;
  const save = (id: string, selected: boolean) =>
    saveFavorite(app.storage, scope, { kind: "movies", id }, selected);
  expect(save("vanished", true)).toBe(true);
  expect(
    saveFavorite(app.storage, scope, { kind: "series", id: "2" }, true),
  ).toBe(true);
  screen.show();
  const filters = () =>
    [...screen.element.querySelectorAll(".rail-category")].map(
      (item) => item.textContent,
    );
  expect(filters()).not.toContain("Favoris");
  expect(save("007", true)).toBe(true);
  expect(save("15", true)).toBe(true);
  screen.show();
  press(app, "down");
  expect(focused().textContent).toBe("Favoris");
  press(app, "ok");
  expect(focusedName()).toBe("Titre commun");
  expect(footer()).toBe("1 sur 2");
  press(app, "ok");
  expect(save("15", false)).toBe(true);
  press(app, "back");
  expect(focusedName()).toBe("Agent A");
  press(app, "ok");
  expect(save("007", false)).toBe(true);
  press(app, "back");
  expect(focused().textContent).toBe("Retour");
  expect(filters()).not.toContain("Favoris");
  press(app, "ok");
  expect(focused().textContent).toBe("Tout");
});

test("OK on a category applies it and focuses its first poster; Back returns one level at a time", async () => {
  const { app, screen } = await open("large");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "down", "down");
  expect(focused().textContent).toBe("Catégorie 2");
  press(app, "ok");
  expect(focused().dataset.index).toBe("0");
  expect(footer()).toContain("1 sur 100");

  press(app, "back");
  expect(focused().textContent).toBe("Catégorie 2");
  expect(focused().getAttribute("aria-pressed")).toBe("true");
  press(app, "back");
  expect(app.stack.contains(screen)).toBe(false);
});

test("the category list slides one entry per step, keeping a neighbour past the focus", async () => {
  const { app } = await open("large");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  // Lay out room for five 52 px entries on a 56 px pitch.
  const list = document.querySelector(
    ".section .rail-category-list",
  ) as HTMLElement;
  const track = document.querySelector(
    ".section .rail-category-track",
  ) as HTMLElement;
  const entries = [
    ...document.querySelectorAll<HTMLElement>(".section .rail-category"),
  ];
  Object.defineProperty(list, "clientHeight", { value: 276 });
  entries.forEach((entry, i) => {
    Object.defineProperty(entry, "offsetTop", { value: i * 56 });
    Object.defineProperty(entry, "offsetHeight", { value: 52 });
  });
  const inView = () =>
    entries
      .filter((entry) => !entry.classList.contains("is-out"))
      .map((entry) => entry.textContent);

  press(app, "down", "down", "down");
  expect(focused().textContent).toBe("Catégorie 3");
  expect(track.style.transform).toBe("translateY(0px)");
  expect(inView()).toEqual([
    "Tout",
    "Catégorie 1",
    "Catégorie 2",
    "Catégorie 3",
    "Catégorie 4",
  ]);

  // Past the last entry but one, the list moves by one entry, not a page.
  press(app, "down");
  expect(focused().textContent).toBe("Catégorie 4");
  expect(track.style.transform).toBe("translateY(-56px)");
  expect(inView()).toEqual([
    "Catégorie 1",
    "Catégorie 2",
    "Catégorie 3",
    "Catégorie 4",
    "Catégorie 5",
  ]);
  press(app, "down");
  expect(track.style.transform).toBe("translateY(-112px)");

  // Up stays put until the focus reaches the first entry but one.
  press(app, "up", "up");
  expect(focused().textContent).toBe("Catégorie 3");
  expect(track.style.transform).toBe("translateY(-112px)");
  press(app, "up");
  expect(track.style.transform).toBe("translateY(-56px)");

  // At the end the last category sits on the bottom edge, with no empty room below.
  const last = entries.length - 1;
  press(app, ...Array<Key>(last - 2).fill("down"));
  expect(focused().textContent).toBe(`Catégorie ${last}`);
  expect(press(app, "down")).toEqual([false]);
  expect(track.style.transform).toBe(`translateY(${-(last - 4) * 56}px)`);
  expect(inView().at(-1)).toBe(`Catégorie ${last}`);

  // Focus moved by Tab or a pointer to a faded entry slides it back into view.
  entries[0].focus();
  expect(track.style.transform).toBe("translateY(0px)");
  expect(inView()[0]).toBe("Tout");
});

test("an explicitly empty category keeps focus on the strip and explains", async () => {
  fake.override("get_vod_categories", {
    body: [
      { category_id: "01", category_name: "Films A" },
      { category_id: "77", category_name: "Vide" },
    ],
  });
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "down", "down", "ok");
  expect(focused().textContent).toBe("Vide");
  expect(document.querySelector(".poster-grid")?.textContent).toContain(
    "Aucun titre dans cette catégorie.",
  );
  expect(press(app, "right")).toEqual([false]);
});

test("a recoverable failure offers Retry for the same section", async () => {
  fake.override("get_vod_streams", { status: 503 });
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Réessayer"));
  fake.override();
  press(app, "ok");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
});

test("a poster opens its detail and Back restores the same poster", async () => {
  const opened = vi.fn();
  const { app } = await open("a", opened);
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "right", "right");
  // Missing artwork shows the name instead of an image.
  expect(focused().querySelector(".poster-placeholder")?.textContent).toBe(
    "Agent A",
  );
  press(app, "ok");
  expect(opened).toHaveBeenCalledWith(expect.objectContaining({ id: "007" }));
  expect(document.activeElement?.textContent).toBe("Fiche : Agent A");
  press(app, "back");
  expect(focused().dataset.index).toBe("1");
});

test("ages are stated in French and unknown dates are not guessed", () => {
  const now = 10 * 24 * 3_600_000;
  expect(age(now - 30_000, now)).toBe("à l’instant");
  expect(age(now - 5 * 60_000, now)).toBe("il y a 5 min");
  expect(age(now - 3 * 3_600_000, now)).toBe("il y a 3 h");
  expect(age(now - 3 * 24 * 3_600_000, now)).toBe("il y a 3 j");
  expect(age(NaN, now)).toBe("date inconnue");
  expect(age(now + 60_000, now)).toBe("date inconnue");
});

test("each press across page boundaries of the 3,001-title grid answers within 0.2 s", async () => {
  const { app } = await open("large");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "right");
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    press(app, "down");
    expect(performance.now() - start).toBeLessThan(200);
    expect(focused().dataset.index).toBe(String((i + 1) * 6));
  }
});

test("opening the focused poster keeps the followed column across a short row", async () => {
  fake.override("get_vod_streams", {
    body: Array.from({ length: 19 }, (_, i) => ({
      stream_id: i + 1,
      name: `Titre ${i + 1}`,
      container_extension: "mp4",
    })),
  });
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "right", "down", "down", "right", "right", "down");
  expect(focused().dataset.index).toBe("18");
  press(app, "ok", "back", "up");
  expect(focused().dataset.index).toBe("14");
});

test("ignored categories are disclosed", async () => {
  fake.override("get_vod_categories", {
    body: [{ category_id: "01", category_name: "Films A" }, { name: "x" }],
  });
  await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  expect(document.querySelector(".section-heading")?.textContent).toContain(
    "1 catégorie illisible ignorée",
  );
});

test("the stated age is recomputed when the section is shown again", async () => {
  const { app, screen } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  const heading = () =>
    document.querySelector(".section-heading")?.textContent ?? "";
  expect(heading()).toContain("à l’instant");
  const later = Date.now() + 3 * 3_600_000;
  vi.spyOn(Date, "now").mockReturnValue(later);
  try {
    app.stack.push(testLayer("Titre"));
    press(app, "back");
    expect(app.stack.top).toBe(screen);
    expect(heading()).toContain("il y a 3 h");
  } finally {
    vi.restoreAllMocks();
  }
});

function titlesList(ids: number[]) {
  return ids.map((id) => ({
    stream_id: id,
    name: `Titre ${id}`,
    container_extension: "mp4",
  }));
}
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

async function returnLater(app: App, hours: number) {
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + hours * 3_600_000);
  press(app, "ok", "back");
}

test("returning after 24 h reloads the list and keeps the focused title and rows", async () => {
  fake.override("get_vod_streams", { body: titlesList(range(1, 19)) });
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "right", "down", "down", "right");
  expect(focused().dataset.index).toBe("13");
  const load = vi.spyOn(app.library(), "load");
  try {
    await returnLater(app, 23);
    expect(load).not.toHaveBeenCalled();

    fake.override("get_vod_streams", {
      body: titlesList([0, ...range(1, 19)]),
    });
    await returnLater(app, 25);
    expect(load).toHaveBeenCalledWith(
      "movies",
      expect.objectContaining({ refresh: true }),
    );
    await vi.waitFor(() => expect(focused().dataset.index).toBe("14"));
    expect(focusedName()).toContain("Titre 14");
    expect((document.querySelector(".tile") as HTMLElement).dataset.index).toBe(
      "6",
    );
  } finally {
    vi.restoreAllMocks();
  }
});

test("a title removed by the reload leaves focus on its old rank and says so", async () => {
  fake.override("get_vod_streams", { body: titlesList(range(1, 19)) });
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "right", "down", "down", "right");
  try {
    fake.override("get_vod_streams", {
      body: titlesList(range(1, 19).filter((id) => id !== 14)),
    });
    await returnLater(app, 25);
    await vi.waitFor(() =>
      expect(document.querySelector(".section-heading")?.textContent).toContain(
        "« Titre 14 » n’est plus dans la liste.",
      ),
    );
    expect(focused().dataset.index).toBe("13");
    expect(focusedName()).toContain("Titre 15");
  } finally {
    vi.restoreAllMocks();
  }
});

test("a list dated in the future is reloaded on return", async () => {
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "right");
  const requests = fake.received("get_vod_streams");
  try {
    await returnLater(app, -2);
    await vi.waitFor(() =>
      expect(fake.received("get_vod_streams")).toBeGreaterThan(requests),
    );
  } finally {
    vi.restoreAllMocks();
  }
});

const twoCategories = [
  { category_id: "1", category_name: "Drames" },
  { category_id: "2", category_name: "Comédies" },
];
const inCategory = (id: number, category: string) => ({
  stream_id: id,
  name: `Titre ${id}`,
  category_id: category,
});

test("a category explored during the reload keeps focus", async () => {
  fake.override("get_vod_categories", { body: twoCategories });
  const body = [inCategory(1, "1"), inCategory(2, "2")];
  fake.override("get_vod_streams", { body });
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "right");
  try {
    fake.override("get_vod_streams", { body, delayMs: 300 });
    const requests = fake.received("get_vod_streams");
    await returnLater(app, 25);
    press(app, "left", "down");
    expect(focused().textContent).toBe("Drames");
    // The fake server delays the preflight and the request: wait for the request, then its reply.
    await vi.waitFor(() =>
      expect(fake.received("get_vod_streams")).toBe(requests + 2),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(focused().textContent).toBe("Drames");
    expect(focused().getAttribute("aria-pressed")).toBe("false");
  } finally {
    vi.restoreAllMocks();
  }
});

test("a menu entry focused during the reload keeps focus", async () => {
  fake.override("get_vod_categories", { body: twoCategories });
  const body = [inCategory(1, "1"), inCategory(2, "2")];
  fake.override("get_vod_streams", { body });
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "right");
  try {
    fake.override("get_vod_streams", { body, delayMs: 300 });
    const requests = fake.received("get_vod_streams");
    await returnLater(app, 25);
    press(app, "left", "up", "up", "up", "up", "up", "down");
    expect(focused().dataset.destination).toBe("home");
    await vi.waitFor(() =>
      expect(fake.received("get_vod_streams")).toBe(requests + 2),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(focused().dataset.destination).toBe("home");
  } finally {
    vi.restoreAllMocks();
  }
});

test("a reload that empties the category still names the removed title", async () => {
  fake.override("get_vod_categories", { body: twoCategories });
  fake.override("get_vod_streams", {
    body: [inCategory(1, "1"), inCategory(2, "2")],
  });
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "down", "ok");
  expect(focusedName()).toContain("Titre 1");
  try {
    fake.override("get_vod_streams", { body: [inCategory(2, "2")] });
    await returnLater(app, 25);
    await vi.waitFor(() =>
      expect(document.querySelector(".section-heading")?.textContent).toContain(
        "« Titre 1 » n’est plus dans la liste.",
      ),
    );
    expect(focused().textContent).toBe("Drames");
  } finally {
    vi.restoreAllMocks();
  }
});

test("an empty list with ignored entries is called incomplete, not empty", async () => {
  fake.override("get_vod_streams", {
    body: [{ stream_id: 5, name: "Seul", category_id: "01" }, { name: "x" }],
  });
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  press(app, "down", "down", "ok");
  expect(document.querySelector(".poster-grid")?.textContent).toContain(
    "la liste est incomplète",
  );
});

test("focus moved without the remote updates where arrows and Back start", async () => {
  const { app } = await open("large");
  await vi.waitFor(() => expect(focused().textContent).toBe("Tout"));
  (document.querySelector('.tile[data-index="8"]') as HTMLElement).focus();
  expect(footer()).toContain("9 sur 3 001");
  press(app, "right");
  expect(focused().dataset.index).toBe("9");
  press(app, "back");
  expect(focused().textContent).toBe("Tout");
});

test("a menu entry focused during the first load keeps focus", async () => {
  fake.override("get_vod_categories", { body: twoCategories });
  fake.override("get_vod_streams", {
    body: [inCategory(1, "1")],
    delayMs: 300,
  });
  const { app } = await open("a");
  expect(focused().textContent).toBe("Annuler");
  press(app, "left", "up", "up", "up", "up", "up", "down");
  expect(focused().dataset.destination).toBe("home");
  await vi.waitFor(() =>
    expect(document.querySelectorAll(".rail-category")).toHaveLength(3),
  );
  expect(focused().dataset.destination).toBe("home");
});

test("Back from a screen opened in the menu during Tout voir's first load returns to its entry", async () => {
  fake.override("get_vod_categories", { body: twoCategories });
  fake.override("get_vod_streams", {
    body: [inCategory(1, "1")],
    delayMs: 300,
  });
  const { app } = await open("a", undefined, null, {
    openAccount: () => testLayer("Compte"),
  });
  expect(focused().textContent).toBe("Annuler");
  press(app, "left", "up", "up", "up", "up", "up", "down", "down", "down");
  expect(focused().dataset.destination).toBe("account");
  press(app, "ok");
  expect(focused().textContent).toBe("Compte");
  // The list arrives while Account covers the section.
  await vi.waitFor(() =>
    expect(document.querySelectorAll(".rail-category")).toHaveLength(3),
  );
  press(app, "back");
  expect(focused().dataset.destination).toBe("account");
});

test("a status action focused without the remote answers Left like the remote", async () => {
  fake.override("get_vod_streams", { status: 503 });
  const { app } = await open("a");
  await vi.waitFor(() => expect(focused().textContent).toBe("Réessayer"));
  const retry = focused();
  press(app, "left");
  expect(document.querySelector(".section .rail")?.contains(focused())).toBe(
    true,
  );
  retry.focus();
  expect(press(app, "left")).toEqual([true]);
  expect(document.querySelector(".section .rail")?.contains(focused())).toBe(
    true,
  );
});

test("Home's Tout voir on a vanished category still lands on All's posters", async () => {
  await open("large", undefined, "999");
  await vi.waitFor(() => expect(focused().dataset.index).toBe("0"));
  expect(
    document.querySelector('.rail-category[aria-pressed="true"]')?.textContent,
  ).toBe("Tout");
});
