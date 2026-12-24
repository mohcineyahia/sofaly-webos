// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";
import type { Movie, Series } from "../api/catalog";
import { detailFixture, expectFocus } from "./detail-fixture";
import { home } from "./home";
import { movieDetail } from "./movie";
import { section } from "./section";
import type { Title } from "./tile";
import { seriesDetail } from "./series";

function typePrefix(...labels: string[]) {
  for (const label of labels) {
    const key = [
      ...document.querySelectorAll<HTMLButtonElement>(".keyboard button"),
    ].find((button) => button.textContent === label);
    expect(key).toBeDefined();
    key!.click();
  }
}

const focused = () => document.activeElement?.textContent;
const focusedTitle = () =>
  document.activeElement?.querySelector(".tile-label")?.textContent;
const position = () =>
  document.querySelector(".search-footer .caption")?.textContent;
const status = () =>
  document.querySelector(".search .status-message")?.textContent;

const film = {
  stream_id: 15,
  name: "|FR| Éclipse boréale",
  container_extension: "mkv",
};
const serial = { series_id: 2, name: "|EN| Éclipse australe" };

test.each([false, true])(
  "section search stays local, scoped, and reachable by remote (category-only %s)",
  async (categoryOnly) => {
    const { app, fake } = await detailFixture();
    const press = app.stack.handleKey.bind(app.stack);
    try {
      fake.override("get_vod_streams", (categoryId) => ({
        body:
          categoryOnly && categoryId === null
            ? []
            : categoryId === "2"
              ? []
              : [film],
      }));
      fake.override("get_series", (categoryId) => ({
        body: categoryOnly && categoryId === null ? [] : [serial],
      }));
      fake.override("get_vod_info", { body: { movie_data: film } });
      fake.override("get_series_info", {
        body: {
          info: { name: serial.name },
          seasons: [{ season_number: 0, name: "Bonus" }],
          episodes: { 0: [] },
        },
      });
      app.stack.push(
        home(app, {
          openSection: (owner, kind) =>
            section(owner, kind, {
              open: (title: Title) =>
                "extension" in title
                  ? movieDetail(owner, title)
                  : seriesDetail(owner, title),
            }),
        }),
      );
      // Home reads both lists once; a section and its search then work from them.
      await vi.waitFor(() =>
        expect(document.querySelector(".home-row")).not.toBeNull(),
      );
      press("left");
      for (const [result, detail, oppositeAction] of [
        ["FR Éclipse boréale", "Lire", "get_series"],
        ["EN Éclipse australe", "Bonus", "get_vod_streams"],
      ]) {
        const oppositeReads = fake.received(oppositeAction);
        // The Home menu leads to Films, then Séries.
        press("down");
        press("ok");
        await expectFocus("Tout");
        const reads = [
          fake.received("get_vod_streams"),
          fake.received("get_series"),
        ];
        // Search sits above the section's place in the menu.
        press("up");
        press("up");
        press("up");
        expect(focused()).toBe("Recherche");
        press("ok");
        expect(status()).toContain("Saisissez");
        press("ok");
        typePrefix("z", "q", "Terminé");
        expect(status()).toContain("Aucun titre trouvé");
        expect(document.querySelector(".search small")).toBeNull();
        press("ok");
        // Clear all empties the query at once, whatever its length.
        typePrefix("Effacer", "l", "Tout effacer", "l", "i", "p", "Terminé");
        expect(document.activeElement?.getAttribute("aria-label")).toBe(
          "Titre : lip",
        );
        expect(
          document.activeElement?.querySelector(".label-clip")?.textContent,
        ).toBe("lip");
        press("down");
        expect(focusedTitle()).toBe(result);
        expect(status()).toContain("1 titre trouvé.");
        expect(position()).toBe("1 sur 1");
        if (categoryOnly)
          expect(status()).toContain("liste complète non confirmée");
        press("ok");
        await expectFocus(detail);
        press("back");
        expect(focusedTitle()).toBe(result);
        press("back");
        expect(focused()).toBe("Recherche");
        press("back");
        expect([
          fake.received("get_vod_streams"),
          fake.received("get_series"),
        ]).toEqual(reads);
        expect(fake.received(oppositeAction)).toBe(oppositeReads);
      }
    } finally {
      await fake.close();
    }
  },
);

test("native focus on a passed result redraws the row so the poster shows", async () => {
  const { app, fake } = await detailFixture();
  const press = app.stack.handleKey.bind(app.stack);
  try {
    fake.override("get_vod_streams", {
      body: [film, { ...film, stream_id: 16, name: "|FR| Éclipse totale" }],
    });
    fake.override("get_series", { body: [] });
    app.stack.push(
      home(app, {
        openSection: (owner, kind) =>
          section(owner, kind, {
            open: (title: Title) => movieDetail(owner, title as Movie),
          }),
      }),
    );
    await vi.waitFor(() =>
      expect(document.querySelector(".home-row")).not.toBeNull(),
    );
    press("left");
    press("down");
    press("ok");
    await expectFocus("Tout");
    press("up");
    press("up");
    press("up");
    expect(focused()).toBe("Recherche");
    press("ok");
    press("ok");
    typePrefix("l", "i", "p", "Terminé");
    press("down");
    press("right");
    expect(position()).toBe("2 sur 2");
    const passed = document.querySelector<HTMLElement>(
      '.search .tile[data-index="0"]',
    )!;
    expect(passed.classList.contains("is-past")).toBe(true);
    passed.focus();
    expect(passed.classList.contains("is-past")).toBe(false);
    expect(position()).toBe("1 sur 2");
  } finally {
    await fake.close();
  }
});

test("returning to a result whose poster failed asks for no ambient artwork", async () => {
  const broken = "https://art.invalid/broken.jpg";
  const { app, fake } = await detailFixture();
  const press = app.stack.handleKey.bind(app.stack);
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLImageElement.prototype,
    "src",
  )!;
  const ambientLoads: string[] = [];
  try {
    fake.override("get_vod_streams", {
      body: [
        { ...film, stream_icon: broken },
        { ...film, stream_id: 16, name: "|FR| Éclipse totale" },
      ],
    });
    fake.override("get_series", { body: [] });
    app.stack.push(
      home(app, {
        openSection: (owner, kind) =>
          section(owner, kind, {
            open: (title: Title) => movieDetail(owner, title as Movie),
          }),
      }),
    );
    await vi.waitFor(() =>
      expect(document.querySelector(".home-row")).not.toBeNull(),
    );
    press("left");
    press("down");
    press("ok");
    await expectFocus("Tout");
    press("up");
    press("up");
    press("up");
    press("ok");
    press("ok");
    typePrefix("l", "i", "p", "Terminé");
    press("down");
    document
      .querySelector('.search .tile[data-index="0"] img')!
      .dispatchEvent(new Event("error"));
    press("right");
    // Let the section underneath settle its own light first.
    await new Promise((resolve) => setTimeout(resolve, 300));
    // Tiles load lazily; the ambient light's offscreen image does not.
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      ...descriptor,
      set(this: HTMLImageElement, value: string) {
        if (this.loading !== "lazy") ambientLoads.push(value);
        descriptor.set!.call(this, value);
      },
    });
    press("left");
    expect(position()).toBe("1 sur 2");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(ambientLoads).not.toContain(broken);
  } finally {
    Object.defineProperty(HTMLImageElement.prototype, "src", descriptor);
    await fake.close();
  }
});

test("a failed retry removes the final ambiguous title from Search and the section", async () => {
  const { app, fake } = await detailFixture();
  const press = app.stack.handleKey.bind(app.stack);
  try {
    fake.override("get_series_categories", {
      body: [{ category_id: "10" }, { category_id: "12" }],
    });
    fake.override("get_series", (id) =>
      id === null
        ? { body: [] }
        : id === "10"
          ? { body: [{ series_id: "2", name: "Série A" }] }
          : { body: { invalid: true } },
    );
    const parent = section(app, "series", {
      open: (title) => seriesDetail(app, title),
    });
    app.stack.push(parent);
    await expectFocus("Tout");
    press("up");
    press("up");
    press("up");
    press("ok");
    press("ok");
    typePrefix("s", "Terminé");
    // Retry sits under the status, above the results.
    press("down");
    expect(focused()).toBe("Réessayer le chargement");
    press("down");
    expect(focusedTitle()).toBe("Série A");

    fake.override("get_series", (id) => ({
      body:
        id === null
          ? []
          : [
              { series_id: "2", name: "Série A" },
              { series_id: "2", name: "Série B" },
            ],
    }));
    press("up");
    press("ok");
    await vi.waitFor(() =>
      expect(status()).toBe("Le catalogue est indisponible."),
    );
    expect(document.querySelector(".search")?.textContent).not.toContain(
      "Série A",
    );
    press("back");
    expect(focused()).toBe("Recherche");
    expect(parent.element.querySelector(".tile")).toBeNull();
    expect(parent.element.querySelector(".status-message")?.textContent).toBe(
      "La réponse du serveur est inutilisable.",
    );
  } finally {
    await fake.close();
  }
});

test.each([false, true])(
  "a retry preserves a result moved along the row while detail is open (%s)",
  async (openDetail) => {
    const { app, fake } = await detailFixture();
    const press = app.stack.handleKey.bind(app.stack);
    const category = { series_id: 2, name: "Série A" };
    try {
      fake.override("get_series_categories", {
        body: [{ category_id: "10" }, { category_id: "12" }],
      });
      fake.override("get_series", (id) =>
        id === null
          ? { body: [] }
          : id === "10"
            ? { body: [category] }
            : { body: { invalid: true } },
      );
      app.stack.push(
        section(app, "series", {
          open: (title) => seriesDetail(app, title),
        }),
      );
      await expectFocus("Tout");
      press("up");
      press("up");
      press("up");
      press("ok");
      expect(status()).toContain("n’ont pas pu être actualisées");
      press("ok");
      typePrefix("s", "Terminé");
      press("down");
      press("down");
      expect(focusedTitle()).toBe("Série A");
      fake.override("get_series", {
        delayMs: 200,
        body: [
          ...Array.from({ length: 7 }, (_, index) => ({
            series_id: index + 10,
            name: `S${index}`,
          })),
          category,
        ],
      });
      press("up");
      press("ok");
      press("down");
      if (openDetail) {
        press("ok");
        await expectFocus("Bonus");
      }
      await vi.waitFor(() => expect(status()).toContain("8 titres trouvés."));
      expect(position()).toBe("8 sur 8");
      if (openDetail) {
        expect(focused()).toBe("Bonus");
        press("back");
      }
      expect(focusedTitle()).toBe("Série A");
      press("back");
      expect(focused()).toBe("Recherche");
      press("right");
      expect(focused()).toContain("Série A");
      press("left");
      expect(focused()).toContain("S6");
      press("back");
      press("up");
      press("up");
      press("up");
      press("ok");
      expect(status()).not.toContain("n’ont pas pu être actualisées");
      press("ok");
      typePrefix("s", "Terminé");
      expect(status()).toContain("8 titres trouvés.");
      expect(position()).toBe("1 sur 8");
      press("down");
      expect(press("left")).toBe(false);
      expect(press("right")).toBe(true);
      expect(position()).toBe("2 sur 8");
      // The focused result is named once, under its poster; the footer only counts.
      expect(focusedTitle()).toBeTruthy();
      expect(document.querySelector(".search-footer")?.textContent).toBe(
        "2 sur 8",
      );
    } finally {
      await fake.close();
    }
  },
);

test("Home searches movies and series together, one row each", async () => {
  const { app, fake } = await detailFixture();
  const press = app.stack.handleKey.bind(app.stack);
  try {
    fake.override("get_vod_streams", { body: [film] });
    // Series fail on Home, so Search reads them itself and shows each row as it lands.
    fake.override("get_series", { body: { invalid: true } });
    fake.override("get_series_info", {
      body: {
        info: { name: serial.name },
        seasons: [{ season_number: 0, name: "Bonus" }],
        episodes: { 0: [] },
      },
    });
    app.stack.push(
      home(app, {
        open: (kind, title) =>
          kind === "movies"
            ? movieDetail(app, title as Movie)
            : seriesDetail(app, title as Series),
      }),
    );
    await vi.waitFor(() =>
      expect(document.querySelector(".home-row")).not.toBeNull(),
    );
    fake.override("get_series", { delayMs: 200, body: [serial] });
    press("left");
    expect(focused()).toBe("Accueil");
    press("up");
    expect(focused()).toBe("Recherche");
    press("ok");
    expect(document.querySelector(".search h1")?.textContent).toBe(
      "Rechercher un film ou une série",
    );
    expect(status()).toBe("Chargement du catalogue…");
    press("ok");
    typePrefix("e", "c", "l", "Terminé");
    const headings = () =>
      [...document.querySelectorAll(".search .row-heading")].map(
        (heading) => heading.textContent,
      );
    expect(headings()).toEqual(["Films1 titre"]);
    await vi.waitFor(() => expect(status()).toBe("2 titres trouvés."));
    expect(headings()).toEqual(["Films1 titre", "Séries1 titre"]);
    const rows = () =>
      [...document.querySelectorAll<HTMLElement>(".search .home-row")].map(
        (row) => row.className.replace("home-row", "").trim(),
      );
    press("down");
    expect(focusedTitle()).toBe("FR Éclipse boréale");
    expect(rows()).toEqual(["", "is-below"]);
    press("down");
    expect(focusedTitle()).toBe("EN Éclipse australe");
    expect(rows()).toEqual(["is-above", ""]);
    expect(position()).toBe("1 sur 1");
    expect(press("down")).toBe(false);
    press("ok");
    await expectFocus("Bonus");
    press("back");
    expect(focusedTitle()).toBe("EN Éclipse australe");
    press("up");
    expect(focusedTitle()).toBe("FR Éclipse boréale");
    press("up");
    expect(focused()).toBe("ecl");
    // Only the series match: the Films row goes, the Séries row takes its place.
    press("ok");
    typePrefix("Tout effacer", "a", "u", "s", "Terminé");
    expect(headings()).toEqual(["Séries1 titre"]);
    press("down");
    expect(focusedTitle()).toBe("EN Éclipse australe");
    // Back closes Search only, back to its menu entry; Home took the series Search read.
    press("back");
    expect(focused()).toBe("Recherche");
    expect(document.querySelector(".home-notice")).toBeNull();
    expect(
      [...document.querySelectorAll(".home .row-heading")].some((heading) =>
        /séries/i.test(heading.textContent ?? ""),
      ),
    ).toBe(true);
  } finally {
    await fake.close();
  }
});

test("a row keeps its title when its list reloads while the focus is elsewhere", async () => {
  const { app, fake } = await detailFixture();
  const press = app.stack.handleKey.bind(app.stack);
  const titles = [
    { series_id: 2, name: "Série A" },
    { series_id: 3, name: "Série B" },
  ];
  try {
    fake.override("get_series_categories", {
      body: [{ category_id: "10" }, { category_id: "12" }],
    });
    fake.override("get_series", (id) =>
      id === null
        ? { body: [] }
        : id === "10"
          ? { body: titles }
          : { body: { invalid: true } },
    );
    app.stack.push(
      section(app, "series", { open: (title) => seriesDetail(app, title) }),
    );
    await expectFocus("Tout");
    press("up");
    press("up");
    press("up");
    press("ok");
    press("ok");
    typePrefix("s", "Terminé");
    press("down");
    press("down");
    press("right");
    expect(focusedTitle()).toBe("Série B");
    fake.override("get_series", { body: titles });
    press("up");
    press("ok");
    await vi.waitFor(() => expect(status()).toBe("2 titres trouvés."));
    expect(position()).toBe("2 sur 2");
    press("down");
    expect(focusedTitle()).toBe("Série B");
  } finally {
    await fake.close();
  }
});

test("Home keeps a notice for a list Search could not read either", async () => {
  const { app, fake } = await detailFixture();
  const press = app.stack.handleKey.bind(app.stack);
  try {
    fake.override("get_vod_streams", { body: { invalid: true } });
    fake.override("get_series", { body: { invalid: true } });
    app.stack.push(
      home(app, {
        open: (kind, title) =>
          kind === "movies"
            ? movieDetail(app, title as Movie)
            : seriesDetail(app, title as Series),
      }),
    );
    await expectFocus("Réessayer");
    fake.override("get_vod_streams", { body: [film] });
    press("left");
    press("up");
    expect(focused()).toBe("Recherche");
    press("ok");
    await vi.waitFor(() =>
      expect(document.querySelector(".search-results .home-row")).toBeNull(),
    );
    await vi.waitFor(() => expect(status()).toContain("Saisissez"));
    press("back");
    expect(document.querySelector(".home .home-row")).not.toBeNull();
    expect(document.querySelector(".home-notice")?.textContent).toContain(
      "Séries",
    );
  } finally {
    await fake.close();
  }
});

test("the keyboard's text input takes typing from the TV keyboard or a phone", async () => {
  const { app, fake } = await detailFixture();
  const press = app.stack.handleKey.bind(app.stack);
  try {
    fake.override("get_vod_streams", { body: [film] });
    app.stack.push(
      section(app, "movies", {
        open: (title) => movieDetail(app, title as Movie),
      }),
    );
    await expectFocus("Tout");
    press("up");
    press("up");
    press("up");
    press("ok");
    press("ok");
    // Up from the first row of keys reaches the input; Left and Right stay in its text.
    expect(press("up")).toBe(true);
    const input = document.activeElement as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    expect(input.getAttribute("aria-label")).toBe("Titre");
    expect(press("left")).toBe(false);
    expect(press("up")).toBe(false);
    input.value = "lip";
    input.dispatchEvent(new Event("input"));
    expect(status()).toContain("1 titre trouvé.");
    press("down");
    expect(focused()).toBe("1");
    // The remote keys keep editing the same value, Tout effacer included.
    typePrefix("Effacer");
    expect(input.value).toBe("li");
    typePrefix("Tout effacer");
    expect(input.value).toBe("");
    expect(status()).toContain("Saisissez");
    press("up");
    expect(document.activeElement).toBe(input);
    press("back");
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Saisir un mot ou une partie du titre",
    );
  } finally {
    await fake.close();
  }
});
