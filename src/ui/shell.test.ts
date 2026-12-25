// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { version } from "../../package.json";
import { FAKE_ACCOUNTS, startFakeXtream } from "../../scripts/fake-xtream.mjs";
import { XtreamError } from "../api/errors";
import { replaceAccount } from "../store/account";
import { readFavorites, saveFavorite } from "../store/favorites";
import { MemoryStorage } from "../store/memory-storage";
import {
  readWatchEntry,
  readWatchHistory,
  saveNextEpisode,
  saveWatchProgress,
} from "../store/watch-history";
import { testLayer } from "./detail-fixture";
import { PERSONAL_CHANGED } from "./app";
import { deviceStorage, startShell } from "./shell";
import { keyboard } from "./sign-in";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

function press(key: string, repeat = false) {
  const event = new KeyboardEvent("keydown", { key, repeat, cancelable: true });
  document.dispatchEvent(event);
  return event;
}

test.each([
  { mark: undefined, label: `Version ${version}` },
  { mark: "CI 42.1", label: `Version ${version} (CI 42.1)` },
])(
  "a blank start shows the signed-out root with $label",
  async ({ mark, label }) => {
    vi.stubEnv("VITE_BUILD_MARK", mark);
    const root = document.createElement("main");
    document.body.replaceChildren(root);

    await import("../main");

    expect(root.querySelector("h1")?.textContent).toBe("Sofaly");
    expect(root.querySelector("p")?.textContent).toBe(label);
    const signIn = root.querySelector("button");
    expect(signIn?.textContent).toBe("Se connecter");
    expect(document.activeElement).toBe(signIn);
  },
);

test("Continue watching opens the exact movie or episode on the fake server and restores its origin", async () => {
  const fake = await startFakeXtream();
  try {
    const storage = new MemoryStorage();
    await replaceAccount(
      storage,
      { server: fake.origin, ...FAKE_ACCOUNTS.a },
      {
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
    const scope = app.account!.scope;
    const film = { kind: "movie", id: "15" } as const;
    const episode = {
      kind: "episode",
      id: "212",
      seriesId: "2",
      season: 1,
      episode: 2,
    } as const;
    saveWatchProgress(
      storage,
      scope,
      film,
      { position: 34, duration: 120 },
      false,
      1,
    );
    saveWatchProgress(
      storage,
      scope,
      episode,
      { position: 48, duration: 120 },
      false,
      2,
    );
    const tile = () =>
      document.activeElement?.querySelector(".tile-label")?.textContent;
    const episodeNote = () =>
      document.activeElement?.querySelector(".tile-note")?.textContent;
    await vi.waitFor(() => expect(tile()).toBe("Série A"));
    expect(episodeNote()).toBe("Saison 1 · Ép. 2");
    expect(container.querySelector(".row-heading")?.textContent).toBe(
      "Continuer à regarder",
    );

    press("Enter");
    expect(document.activeElement?.textContent).toBe("Reprendre");
    expect(container.querySelector(".dialog-message")?.textContent).toBe(
      "Position enregistrée : 48 s.",
    );
    press("Escape");
    expect(tile()).toBe("Série A");
    expect(episodeNote()).toBe("Saison 1 · Ép. 2");
    press("Enter");
    press("Enter");
    await vi.waitFor(() =>
      expect(
        container.querySelector("video")?.getAttribute("aria-label"),
      ).toContain("Épisode 2"),
    );
    saveWatchProgress(storage, scope, episode, {
      position: 114,
      duration: 120,
    });
    press("Escape");
    expect(tile()).toBe("Titre commun");

    press("Enter");
    expect(document.activeElement?.textContent).toBe("Reprendre");
    press("ArrowRight");
    expect(document.activeElement?.textContent).toBe("Recommencer");
    press("Enter");
    await vi.waitFor(() =>
      expect(container.querySelector("video")?.getAttribute("aria-label")).toBe(
        "Titre commun",
      ),
    );
    saveWatchProgress(storage, scope, film, { position: 114, duration: 120 });
    press("Escape");
    expect(document.activeElement?.textContent).toBe("Retour");
    press("Enter");
    expect(container.textContent).not.toContain("Continuer à regarder");
    expect(tile()).toBe("Titre commun");
  } finally {
    await fake.close();
  }
});

test("a finished episode keeps its series in Continue watching on the next episode, from 0", async () => {
  const fake = await startFakeXtream();
  try {
    const storage = new MemoryStorage();
    await replaceAccount(
      storage,
      { server: fake.origin, ...FAKE_ACCOUNTS.a },
      { confirm: async () => true },
    );
    const container = document.createElement("div");
    document.body.replaceChildren(container);
    const { app } = startShell(container, {
      version: "1.0.0",
      buildMark: undefined,
      storage,
    });
    const scope = app.account!.scope;
    const episode = (season: number, number: number) =>
      ({
        kind: "episode",
        id: `2${season}${number}`,
        seriesId: "2",
        season,
        episode: number,
      }) as const;
    // An older resumable episode of the same series does not add a second tile.
    saveWatchProgress(
      storage,
      scope,
      episode(1, 1),
      { position: 40, duration: 120 },
      false,
      1,
    );
    saveWatchProgress(
      storage,
      scope,
      episode(1, 2),
      { position: 118, duration: 120 },
      false,
      2,
    );
    saveNextEpisode(storage, scope, episode(1, 2), {
      id: "221",
      season: 2,
      episode: 1,
    });
    const tile = () =>
      document.activeElement?.querySelector(".tile-label")?.textContent;
    const note = () =>
      document.activeElement?.querySelector(".tile-note")?.textContent;
    await vi.waitFor(() => expect(tile()).toBe("Série A"));
    expect(note()).toBe("Saison 2 · Ép. 1");
    expect(
      container.querySelector(".home-row")?.querySelectorAll(".tile").length,
    ).toBe(1);

    press("Enter");
    // The next episode plays from the start; its prompt also leads to the series.
    expect(container.querySelector(".dialog-message")?.textContent).toBe(
      "Lecture depuis le début.",
    );
    expect(
      [...container.querySelectorAll(".dialog-actions button")].map(
        (button) => button.textContent,
      ),
    ).toEqual(["Lire", "Voir la fiche"]);
    expect(document.activeElement?.textContent).toBe("Lire");
    press("Enter");
    await vi.waitFor(() =>
      expect(container.querySelector("video")?.getAttribute("src")).toMatch(
        /\/221\.mkv$/,
      ),
    );
    expect(container.querySelector(".dialog-message")).toBeNull();
    saveWatchProgress(storage, scope, episode(2, 1), {
      position: 50,
      duration: 120,
    });
    press("Escape");
    // Same tile identity: the series now resumes the episode it moved on to.
    expect(tile()).toBe("Série A");
    expect(note()).toBe("Saison 2 · Ép. 1");

    saveWatchProgress(storage, scope, episode(2, 2), {
      position: 120,
      duration: 120,
    });
    saveNextEpisode(storage, scope, episode(2, 2), null);
    press("Enter");
    expect(document.activeElement?.textContent).toBe("Reprendre");
    press("Escape");
    // The emptied row hands focus to Return, as for any finished title.
    expect(document.activeElement?.textContent).toBe("Retour");
    press("Enter");
    expect(container.textContent).not.toContain("Continuer à regarder");
  } finally {
    await fake.close();
  }
});

test("Home follows a series whose tile moves on, and shows a successor recorded after Home returned", async () => {
  const fake = await startFakeXtream();
  try {
    const storage = new MemoryStorage();
    await replaceAccount(
      storage,
      { server: fake.origin, ...FAKE_ACCOUNTS.a },
      { confirm: async () => true },
    );
    const container = document.createElement("div");
    document.body.replaceChildren(container);
    const { app } = startShell(container, {
      version: "1.0.0",
      buildMark: undefined,
      storage,
    });
    const scope = app.account!.scope;
    const first = {
      kind: "episode",
      id: "211",
      seriesId: "2",
      season: 1,
      episode: 1,
    } as const;
    saveWatchProgress(
      storage,
      scope,
      first,
      { position: 40, duration: 120 },
      false,
      1,
    );
    saveWatchProgress(
      storage,
      scope,
      { kind: "movie", id: "15" },
      { position: 40, duration: 120 },
      false,
      2,
    );
    const tile = () =>
      document.activeElement?.querySelector(".tile-label")?.textContent;
    const note = () =>
      document.activeElement?.querySelector(".tile-note")?.textContent;
    await vi.waitFor(() => expect(tile()).toBe("Titre commun"));
    press("ArrowRight");
    expect(tile()).toBe("Série A");
    press("Enter");
    press("Enter");
    await vi.waitFor(() =>
      expect(container.querySelector("video")?.getAttribute("src")).toMatch(
        /\/211\.mkv$/,
      ),
    );
    // Finished with a known successor: the series moves to the front and keeps the focus.
    saveWatchProgress(storage, scope, first, { position: 120, duration: 120 });
    saveNextEpisode(storage, scope, first, {
      id: "212",
      season: 1,
      episode: 2,
    });
    press("Escape");
    expect(tile()).toBe("Série A");
    expect(note()).toBe("Saison 1 · Ép. 2");

    // Finished before its successor is known: Home returns without the series.
    press("Enter");
    press("Enter");

    await vi.waitFor(() =>
      expect(container.querySelector("video")?.getAttribute("src")).toMatch(
        /\/212\.mkv$/,
      ),
    );
    const second = { ...first, id: "212", episode: 2 } as const;
    saveWatchProgress(storage, scope, second, { position: 120, duration: 120 });
    press("Escape");
    expect(tile()).toBe("Titre commun");
    expect(container.textContent).not.toContain("Ép. 1");

    saveNextEpisode(storage, scope, second, {
      id: "221",
      season: 2,
      episode: 1,
    });
    document.dispatchEvent(new Event(PERSONAL_CHANGED));
    expect(tile()).toBe("Titre commun");
    press("ArrowLeft");
    expect(tile()).toBe("Série A");
    expect(note()).toBe("Saison 2 · Ép. 1");
  } finally {
    await fake.close();
  }
});

test("Continue watching leads to the detail, and progress shows on tiles, episodes and the movie", async () => {
  const fake = await startFakeXtream();
  try {
    const storage = new MemoryStorage();
    await replaceAccount(
      storage,
      { server: fake.origin, ...FAKE_ACCOUNTS.a },
      { confirm: async () => true },
    );
    const container = document.createElement("div");
    document.body.replaceChildren(container);
    const { app } = startShell(container, {
      version: "1.0.0",
      buildMark: undefined,
      storage,
    });
    const scope = app.account!.scope;
    const episode = (number: number) =>
      ({
        kind: "episode",
        id: `21${number}`,
        seriesId: "2",
        season: 1,
        episode: number,
      }) as const;
    saveWatchProgress(
      storage,
      scope,
      { kind: "movie", id: "15" },
      { position: 60, duration: 120 },
      false,
      1,
    );
    saveWatchProgress(
      storage,
      scope,
      episode(1),
      { position: 120, duration: 120 },
      false,
      2,
    );
    saveWatchProgress(
      storage,
      scope,
      episode(2),
      { position: 30, duration: 120 },
      false,
      3,
    );
    const label = () => document.activeElement?.textContent;
    const tile = () =>
      document.activeElement?.querySelector(".tile-label")?.textContent;
    const fill = (host: Element | null | undefined) =>
      host?.querySelector<HTMLElement>(".watch-progress-fill")?.style.width;
    const choices = () =>
      [...container.querySelectorAll(".dialog-actions button")].map(
        (button) => button.textContent,
      );
    await vi.waitFor(() => expect(tile()).toBe("Série A"));
    expect(fill(document.activeElement?.querySelector(".poster"))).toBe("25%");

    press("Enter");
    expect(choices()).toEqual(["Reprendre", "Recommencer", "Voir la fiche"]);
    press("ArrowRight");
    press("ArrowRight");
    press("Enter");
    await vi.waitFor(() =>
      expect(document.activeElement?.matches(".detail-seasons button")).toBe(
        true,
      ),
    );
    expect(container.querySelector(".dialog-layer")).toBeNull();
    press("ArrowRight");
    expect(label()).toBe("Saison 1");
    press("Enter");
    const rows = [...container.querySelectorAll(".detail-episodes .action")];
    expect(rows.map(fill)).toEqual(["100%", "25%"]);
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "Épisode 1 · Série A S1E1, vu",
      "Épisode 2 · Série A S1E2, vu à 25 %",
    ]);
    press("Escape");
    press("Escape");
    // Back from the detail lands on the tile that led to it.
    expect(tile()).toBe("Série A");

    press("ArrowRight");
    expect(tile()).toBe("Titre commun");
    expect(fill(document.activeElement?.querySelector(".poster"))).toBe("50%");
    press("Enter");
    expect(choices()).toEqual(["Reprendre", "Recommencer", "Voir la fiche"]);
    press("ArrowLeft");
    expect(label()).toBe("Reprendre");
    press("ArrowRight");
    press("ArrowRight");
    press("Enter");
    await vi.waitFor(() => expect(label()).toBe("Lire"));
    expect(fill(document.activeElement)).toBe("50%");
    press("Escape");
    expect(tile()).toBe("Titre commun");
  } finally {
    await fake.close();
  }
});
test("History removes a title from Continue watching, keeps favorites and persists after relaunch", async () => {
  const fake = await startFakeXtream();
  try {
    const storage = new MemoryStorage();
    await replaceAccount(
      storage,
      { server: fake.origin, ...FAKE_ACCOUNTS.a },
      { confirm: async () => true },
    );
    const start = () => {
      const container = document.createElement("div");
      document.body.replaceChildren(container);
      return {
        container,
        ...startShell(container, {
          version: "1.0.0",
          buildMark: undefined,
          storage,
        }),
      };
    };
    const { app, container } = start();
    const scope = app.account!.scope;
    const episode = {
      kind: "episode",
      id: "212",
      seriesId: "2",
      season: 1,
      episode: 2,
    } as const;
    saveWatchProgress(
      storage,
      scope,
      { kind: "movie", id: "15" },
      { position: 40, duration: 120 },
      false,
      1,
    );
    saveWatchProgress(
      storage,
      scope,
      episode,
      { position: 50, duration: 120 },
      false,
      2,
    );
    saveFavorite(storage, scope, { kind: "series", id: "2" }, true);
    const label = () => document.activeElement?.textContent;
    const tile = () =>
      document.activeElement?.querySelector(".tile-label")?.textContent;
    const note = () =>
      document.activeElement?.querySelector(".tile-note")?.textContent;
    const choices = () =>
      [...container.querySelectorAll(".dialog-actions button")].map(
        (button) => button.textContent,
      );
    const menu = (destination: string) => {
      press("ArrowLeft");
      for (let i = 0; i < 8; i++) {
        const at = (document.activeElement as HTMLElement | null)?.dataset
          .destination;
        if (at === destination) return;
        press("ArrowDown");
      }
      throw new Error(`No ${destination} entry`);
    };
    await vi.waitFor(() => expect(tile()).toBe("Série A"));

    menu("history");
    press("Enter");
    await vi.waitFor(() => expect(tile()).toBe("Titre commun"));
    expect(container.querySelector(".personal h1")?.textContent).toBe(
      "Historique",
    );
    expect(
      [...container.querySelectorAll(".personal .row-heading")].map(
        (heading) => heading.textContent,
      ),
    ).toEqual(["Films", "Séries"]);
    press("ArrowDown");
    expect(tile()).toBe("Série A");
    expect(note()).toBe("Saison 1 · Ép. 2");
    press("Enter");
    expect(choices()).toEqual(["Ouvrir la fiche", "Retirer de l’historique"]);
    press("ArrowRight");
    press("Enter");
    // The confirmation opens on Cancel; Back or Cancel keeps the title.
    expect(label()).toBe("Annuler");
    press("Escape");
    expect(tile()).toBe("Série A");
    press("Enter");
    press("ArrowRight");
    press("Enter");
    press("ArrowRight");
    expect(label()).toBe("Retirer");
    press("Enter");
    // The emptied Séries row hands the focus to the nearest row.
    await vi.waitFor(() => expect(tile()).toBe("Titre commun"));
    expect(container.querySelectorAll(".personal .home-row").length).toBe(1);
    expect(readWatchEntry(storage, scope, episode)).toBeUndefined();
    expect(readFavorites(storage, scope)).toEqual([
      { kind: "series", id: "2" },
    ]);

    // Back closes History only; Home's Continue row no longer has the series.
    press("Escape");
    expect(
      (document.activeElement as HTMLElement | null)?.dataset.destination,
    ).toBe("history");
    const continueRow = container.querySelector(".home .home-row");
    expect(continueRow?.querySelector(".row-heading")?.textContent).toBe(
      "Continuer à regarder",
    );
    expect(
      [...continueRow!.querySelectorAll(".tile-label:not(.tile-note)")].map(
        (label) => label.textContent,
      ),
    ).toEqual(["Titre commun"]);

    press("Enter");
    await vi.waitFor(() => expect(tile()).toBe("Titre commun"));
    press("ArrowDown");
    expect(label()).toBe("Tout effacer");
    press("Enter");
    expect(label()).toBe("Annuler");
    press("ArrowRight");
    press("Enter");
    await vi.waitFor(() => expect(label()).toBe("Retour"));
    expect(container.querySelector(".personal")?.textContent).toContain(
      "Aucun titre dans l’historique.",
    );
    expect(label()).toBe("Retour");

    const relaunched = start();
    await vi.waitFor(() => expect(tile()).toBe("Série A"));
    expect(
      relaunched.container.querySelector(".row-heading")?.textContent,
    ).toBe("Favoris");
    expect(readWatchHistory(storage, scope).entries).toEqual([]);
  } finally {
    await fake.close();
  }
});

test("History retries a failed list, keeps Clear all for unavailable titles and reports a failed change", async () => {
  const fake = await startFakeXtream();
  try {
    const storage = new MemoryStorage();
    await replaceAccount(
      storage,
      { server: fake.origin, ...FAKE_ACCOUNTS.a },
      { confirm: async () => true },
    );
    const container = document.createElement("div");
    document.body.replaceChildren(container);
    const { app } = startShell(container, {
      version: "1.0.0",
      buildMark: undefined,
      storage,
    });
    const scope = app.account!.scope;
    const sample = { position: 40, duration: 120 };
    saveWatchProgress(storage, scope, { kind: "movie", id: "15" }, sample);
    saveWatchProgress(
      storage,
      scope,
      { kind: "episode", id: "212", seriesId: "2", season: 1, episode: 2 },
      sample,
    );
    saveWatchProgress(storage, scope, { kind: "movie", id: "gone" }, sample);
    const label = () => document.activeElement?.textContent;
    const tile = () =>
      document.activeElement?.querySelector(".tile-label")?.textContent;
    const caption = () =>
      container.querySelector(".personal-header .caption")?.textContent;
    const rows = () =>
      [...container.querySelectorAll(".personal .row-heading")].map(
        (heading) => heading.textContent,
      );
    await vi.waitFor(() =>
      expect(container.querySelector(".home .home-row")).not.toBeNull(),
    );
    const library = app.library();
    const load = library.load.bind(library);
    vi.spyOn(library, "load").mockImplementation((kind, options) =>
      kind === "series"
        ? Promise.reject(new XtreamError("timeout"))
        : load(kind, options),
    );
    press("ArrowLeft");
    for (let i = 0; i < 8; i++)
      if (
        (document.activeElement as HTMLElement | null)?.dataset.destination !==
        "history"
      )
        press("ArrowDown");
    expect(
      (document.activeElement as HTMLElement | null)?.dataset.destination,
    ).toBe("history");
    press("Enter");
    // Films arrived, Séries did not: its title waits for Retry with the others.
    await vi.waitFor(() => expect(label()).toBe("Réessayer"));
    expect(rows()).toEqual(["Films"]);
    expect(caption()).toContain("2 titres indisponibles");
    vi.mocked(library.load).mockImplementation(load);
    press("Enter");
    // The rows stay on screen while the list is read again.
    expect(rows()).toEqual(["Films"]);
    await vi.waitFor(() => expect(rows()).toEqual(["Films", "Séries"]));
    expect(caption()).toContain("1 titre indisponible");

    // Pointer focus on a Séries poster moves the remembered row with it.
    container
      .querySelectorAll<HTMLElement>(".personal .home-row")[1]
      .querySelector<HTMLElement>(".tile")!
      .focus();
    press("ArrowUp");
    expect(tile()).toBe("Titre commun");

    // A refused write is reported where it can be seen, and nothing is lost.
    const setItem = vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    press("Enter");
    press("ArrowRight");
    press("Enter");
    press("ArrowRight");
    press("Enter");
    await vi.waitFor(() =>
      expect(container.querySelector(".personal-alert")?.textContent).toBe(
        "Impossible de modifier l’historique.",
      ),
    );
    expect(
      container.querySelector<HTMLElement>(".personal-alert")?.hidden,
    ).toBe(false);
    expect(rows()).toEqual(["Films", "Séries"]);
    setItem.mockRestore();

    // Once the available titles are gone, Clear all still erases the unavailable one.
    press("Enter");
    press("ArrowRight");
    press("Enter");
    press("ArrowRight");
    press("Enter");
    await vi.waitFor(() => expect(rows()).toEqual(["Séries"]));
    expect(
      container.querySelector<HTMLElement>(".personal-alert")?.hidden,
    ).toBe(true);
    press("Enter");
    press("ArrowRight");
    press("Enter");
    press("ArrowRight");
    press("Enter");
    await vi.waitFor(() => expect(label()).toBe("Tout effacer"));
    expect(rows()).toEqual([]);
    expect(caption()).toContain("1 titre indisponible");
    press("Enter");
    press("ArrowRight");
    press("Enter");
    await vi.waitFor(() => expect(label()).toBe("Retour"));
    expect(readWatchHistory(storage, scope).entries).toEqual([]);
  } finally {
    await fake.close();
  }
});
test("History can still be cleared when no list can be read", async () => {
  const fake = await startFakeXtream();
  try {
    const storage = new MemoryStorage();
    await replaceAccount(
      storage,
      { server: fake.origin, ...FAKE_ACCOUNTS.a },
      { confirm: async () => true },
    );
    const container = document.createElement("div");
    document.body.replaceChildren(container);
    const { app } = startShell(container, {
      version: "1.0.0",
      buildMark: undefined,
      storage,
    });
    const scope = app.account!.scope;
    saveWatchProgress(
      storage,
      scope,
      { kind: "movie", id: "15" },
      { position: 40, duration: 120 },
    );
    const label = () => document.activeElement?.textContent;
    await vi.waitFor(() =>
      expect(container.querySelector(".home .home-row")).not.toBeNull(),
    );
    vi.spyOn(app.library(), "load").mockRejectedValue(
      new XtreamError("timeout"),
    );
    press("ArrowLeft");
    for (let i = 0; i < 8; i++)
      if (
        (document.activeElement as HTMLElement | null)?.dataset.destination !==
        "history"
      )
        press("ArrowDown");
    press("Enter");
    await vi.waitFor(() => expect(label()).toBe("Réessayer"));
    press("ArrowDown");
    expect(label()).toBe("Tout effacer");
    press("Enter");
    press("ArrowRight");
    press("Enter");
    await vi.waitFor(() =>
      expect(readWatchHistory(storage, scope).entries).toEqual([]),
    );
    expect(label()).toBe("Réessayer");
  } finally {
    await fake.close();
  }
});
test("Favorites lists movies and series apart and follows a favorite removed in a detail", async () => {
  const fake = await startFakeXtream();
  try {
    const storage = new MemoryStorage();
    await replaceAccount(
      storage,
      { server: fake.origin, ...FAKE_ACCOUNTS.a },
      { confirm: async () => true },
    );
    const container = document.createElement("div");
    document.body.replaceChildren(container);
    const { app } = startShell(container, {
      version: "1.0.0",
      buildMark: undefined,
      storage,
    });
    const scope = app.account!.scope;
    saveFavorite(storage, scope, { kind: "series", id: "2" }, true);
    saveFavorite(storage, scope, { kind: "movies", id: "15" }, true);
    const label = () => document.activeElement?.textContent;
    const tile = () =>
      document.activeElement?.querySelector(".tile-label")?.textContent;
    await vi.waitFor(() => expect(tile()).toBe("Titre commun"));
    press("ArrowLeft");
    for (let i = 0; i < 8; i++)
      if (
        (document.activeElement as HTMLElement | null)?.dataset.destination !==
        "favorites"
      )
        press("ArrowDown");
    expect(
      (document.activeElement as HTMLElement | null)?.dataset.destination,
    ).toBe("favorites");
    press("Enter");
    await vi.waitFor(() => expect(tile()).toBe("Titre commun"));
    expect(container.querySelector(".personal h1")?.textContent).toBe(
      "Favoris",
    );
    press("Enter");
    await vi.waitFor(() => expect(label()).toBe("Lire"));
    press("ArrowUp");
    expect(label()).toBe("Favori");
    press("Enter");
    press("Escape");
    expect(tile()).toBe("Série A");
    expect(container.querySelectorAll(".personal .home-row").length).toBe(1);
    press("Escape");
    expect(
      (document.activeElement as HTMLElement | null)?.dataset.destination,
    ).toBe("favorites");
  } finally {
    await fake.close();
  }
});
test("favorites can be toggled from both details, restored on relaunch and removed at the same Home rank", async () => {
  const fake = await startFakeXtream();
  try {
    const storage = new MemoryStorage();
    await replaceAccount(
      storage,
      { server: fake.origin, ...FAKE_ACCOUNTS.a },
      {
        confirm: async () => true,
      },
    );
    const start = () => {
      const container = document.createElement("div");
      document.body.replaceChildren(container);
      const { app } = startShell(container, {
        version: "1.0.0",
        buildMark: undefined,
        storage,
      });
      return { app, container };
    };
    const { app } = start();
    const scope = app.account!.scope;
    const missing = { kind: "movies", id: "vanished" } as const;
    expect(saveFavorite(storage, scope, missing, true)).toBe(true);
    const label = () => document.activeElement?.textContent;
    const tile = () =>
      document.activeElement?.querySelector(".tile-label")?.textContent;
    const toggle = async (primary: string, expected: boolean) => {
      await vi.waitFor(() => expect(label()).toBe(primary));
      const previous = document.activeElement;
      press("ArrowUp");
      expect(label()).toBe("Favori");
      press("Enter");
      expect(document.activeElement?.getAttribute("aria-pressed")).toBe(
        String(expected),
      );
      press("ArrowDown");
      expect(document.activeElement).toBe(previous);
      press("Escape");
    };
    await vi.waitFor(() => expect(tile()).toBe("Titre commun"));
    expect(document.querySelector(".row-heading")?.textContent).toMatch(
      /^Films A/,
    );
    press("Enter");
    await toggle("Lire", true);
    expect(tile()).toBe("Titre commun");

    press("ArrowDown");
    expect(tile()).toBe("Série A");
    press("Enter");
    await vi.waitFor(() =>
      expect(document.activeElement?.matches(".detail-seasons button")).toBe(
        true,
      ),
    );
    press("ArrowRight");
    await toggle("Saison 1", true);

    const { container } = start();
    await vi.waitFor(() => expect(tile()).toBe("Série A"));
    expect(container.querySelector(".row-heading")?.textContent).toBe(
      "Favoris",
    );
    press("Enter");
    await vi.waitFor(() =>
      expect(document.activeElement?.matches(".detail-seasons button")).toBe(
        true,
      ),
    );
    press("ArrowRight");
    await toggle("Saison 1", false);
    expect(tile()).toBe("Titre commun");
    press("Enter");
    await toggle("Lire", false);
    expect(label()).toBe("Retour");
    press("Enter");
    expect(container.querySelector(".row-heading")?.textContent).toMatch(
      /^Films A/,
    );
    expect(readFavorites(storage, scope)).toEqual([missing]);
  } finally {
    await fake.close();
  }
});

test("Back closes a child, and Back on the root stays with the platform", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  const root = document.activeElement;
  app.stack.push(testLayer("Titre synthétique"));
  expect(container.textContent).toContain("Titre synthétique");

  expect(press("Escape").defaultPrevented).toBe(true);
  expect(app.stack.depth).toBe(1);
  expect(document.activeElement).toBe(root);
  expect(press("Escape").defaultPrevented).toBe(false);
  expect(press("ArrowDown").defaultPrevented).toBe(true);
});

test("a paused shell ignores the remote until resumed", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const shell = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  shell.app.stack.push(testLayer("Titre"));
  shell.pause();
  press("Escape");
  expect(shell.app.stack.depth).toBe(2);
  shell.resume();
  press("Escape");
  expect(shell.app.stack.depth).toBe(1);
});

test("a held Back closes one layer and never reaches the platform", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  app.stack.push(testLayer("Un"));
  app.stack.push(testLayer("Deux"));
  press("Escape");
  expect(press("Escape", true).defaultPrevented).toBe(true);
  expect(press("Escape", true).defaultPrevented).toBe(true);
  expect(app.stack.depth).toBe(2);
});

test("webOS Back closes one layer per press and hands only the root's Back to the platform", () => {
  const platformBack = vi.fn();
  vi.stubGlobal("webOSSystem", { platformBack });
  try {
    const container = document.createElement("div");
    document.body.replaceChildren(container);
    const { app } = startShell(container, {
      version: "1.0.0",
      buildMark: undefined,
      storage: new MemoryStorage(),
    });
    app.stack.push(testLayer("Un"));
    app.stack.push(testLayer("Deux"));
    const back = () => {
      const event = new KeyboardEvent("keydown", {
        key: "Unidentified",
        keyCode: 461,
        cancelable: true,
      });
      document.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect([back(), back()]).toEqual([true, true]);
    expect(app.stack.depth).toBe(1);
    expect(platformBack).not.toHaveBeenCalled();
    expect(back()).toBe(true);
    expect(platformBack).toHaveBeenCalledOnce();
    expect(app.stack.depth).toBe(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a storage that refuses reads falls back to memory", () => {
  vi.stubGlobal("localStorage", {
    getItem() {
      throw new DOMException("denied", "SecurityError");
    },
  });
  try {
    expect(deviceStorage()).toBeInstanceOf(MemoryStorage);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("in a text input, Backspace and the caret keys edit the text; Escape still closes", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  let value = "abc";
  app.stack.push(
    keyboard(app, {
      label: "Titre",
      concealed: false,
      native: true,
      get: () => value,
      set: (next) => (value = next),
    }),
  );
  const depth = app.stack.depth;
  press("ArrowUp");
  const input = document.activeElement as HTMLInputElement;
  expect(input.tagName).toBe("INPUT");
  for (const key of ["Backspace", "Enter", "ArrowLeft", "ArrowRight"])
    expect(press(key).defaultPrevented).toBe(false);
  expect(app.stack.depth).toBe(depth);
  expect(press("ArrowDown").defaultPrevented).toBe(true);
  press("ArrowUp");
  press("Escape");
  expect(app.stack.depth).toBe(depth - 1);
});

test("a concealed value never gets a text input", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  app.stack.push(
    keyboard(app, {
      label: "Mot de passe",
      concealed: true,
      native: true,
      get: () => "secret",
      set: () => undefined,
    }),
  );
  expect(container.querySelector(".keyboard input")).toBeNull();
  expect(container.querySelector(".keyboard-preview")?.textContent).toBe(
    "••••••",
  );
});
