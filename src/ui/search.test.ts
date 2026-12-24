// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";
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
        ["Film : |FR| Éclipse boréale", "Lire", "get_series"],
        ["Série : |EN| Éclipse australe", "Bonus", "get_vod_streams"],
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
        typePrefix("Effacer", "Effacer", "l", "i", "p", "Terminé");
        expect(document.activeElement?.getAttribute("aria-label")).toBe(
          "Titre : lip",
        );
        expect(
          document.activeElement?.querySelector(".label-clip")?.textContent,
        ).toBe("lip");
        press("down");
        expect(focused()).toBe(result);
        expect(status()).toContain("1–1 / 1");
        if (categoryOnly)
          expect(status()).toContain("liste complète non confirmée");
        press("ok");
        await expectFocus(detail);
        press("back");
        expect(focused()).toBe(result);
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
    press("down");
    expect(focused()).toBe("Série : Série A");

    fake.override("get_series", (id) => ({
      body:
        id === null
          ? []
          : [
              { series_id: "2", name: "Série A" },
              { series_id: "2", name: "Série B" },
            ],
    }));
    press("down");
    press("ok");
    await vi.waitFor(() =>
      expect(status()).toBe("Le catalogue est indisponible."),
    );
    expect(document.querySelector(".search")?.textContent).not.toContain(
      "Série : Série A",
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
  "a retry preserves a result moved to another page while detail is open (%s)",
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
      expect(focused()).toBe("Série : Série A");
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
      press("down");
      press("ok");
      press("up");
      if (openDetail) {
        press("ok");
        await expectFocus("Bonus");
      }
      await vi.waitFor(() => expect(status()).toContain("7–8 / 8"));
      if (openDetail) {
        expect(focused()).toBe("Bonus");
        press("back");
      }
      expect(focused()).toBe("Série : Série A");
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
      expect(status()).toContain("1–6 / 8");
    } finally {
      await fake.close();
    }
  },
);
