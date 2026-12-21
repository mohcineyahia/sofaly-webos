// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";
import { detailFixture, expectFocus } from "./detail-fixture";
import { home } from "./home";
import { search } from "./search";

test("the remote searches cached titles by prefix and Back restores either detail's result", async () => {
  const { app, fake } = await detailFixture();
  const press = app.stack.handleKey.bind(app.stack);
  const key = (label: string) => {
    const button = [
      ...document.querySelectorAll<HTMLButtonElement>(".keyboard button"),
    ].find((button) => button.textContent === label);
    expect(button).toBeDefined();
    button!.click();
  };
  try {
    await Promise.all([
      app.library().load("movies"),
      app.library().load("series"),
    ]);
    const movieReads = fake.received("get_vod_streams");
    const seriesReads = fake.received("get_series");
    app.stack.push(home(app, { openSearch: search }));
    press("down");
    press("right");
    expect(document.activeElement?.textContent).toBe("Rechercher");
    press("ok");
    await vi.waitFor(() =>
      expect(
        document.querySelector(".search .status-message")?.textContent,
      ).toContain("Saisissez"),
    );
    press("ok");
    press("down");
    press("right");
    press("right");
    press("right");
    press("right");
    expect(document.activeElement?.textContent).toBe("e");
    press("ok");
    press("back");
    expect(document.querySelector(".search .status-message")?.textContent).toBe(
      "Aucun titre trouvé.",
    );

    press("ok");
    key("Effacer");
    key("t");
    key("i");
    press("back");
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Début du titre : ti",
    );
    press("down");
    expect(document.activeElement?.textContent).toBe("Film : Titre commun");
    press("ok");
    await expectFocus("Lire");
    press("back");
    expect(document.activeElement?.textContent).toBe("Film : Titre commun");

    press("up");
    press("ok");
    key("Effacer");
    key("Effacer");
    key("s");
    key("e");
    press("back");
    press("down");
    expect(document.activeElement?.textContent).toBe("Série : Série A");
    press("ok");
    await expectFocus("Bonus");
    press("back");
    expect(document.activeElement?.textContent).toBe("Série : Série A");
    press("back");
    expect(document.activeElement?.textContent).toBe("Rechercher");
    expect(fake.received("get_vod_streams")).toBe(movieReads);
    expect(fake.received("get_series")).toBe(seriesReads);
  } finally {
    await fake.close();
  }
});

test.each([false, true])(
  "a retry preserves a result moved to another page while detail is open (%s)",
  async (openDetail) => {
    const { app, fake } = await detailFixture();
    const press = app.stack.handleKey.bind(app.stack);
    const status = () =>
      document.querySelector(".search .status-message")?.textContent;
    try {
      fake.override("get_vod_streams", { body: { invalid: true } });
      app.stack.push(home(app, { openSearch: search }));
      press("down");
      press("right");
      press("ok");
      await vi.waitFor(() => expect(status()).toContain("catalogue partiel"));
      press("ok");
      [...document.querySelectorAll<HTMLButtonElement>(".keyboard button")]
        .find((button) => button.textContent === "s")
        ?.click();
      press("back");
      press("down");
      expect(document.activeElement?.textContent).toBe("Série : Série A");
      fake.override("get_vod_streams", {
        delayMs: 200,
        body: Array.from({ length: 7 }, (_, index) => ({
          stream_id: index + 10,
          name: `S${index}`,
          container_extension: "mkv",
        })),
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
        expect(document.activeElement?.textContent).toBe("Bonus");
        press("back");
      }
      expect(document.activeElement?.textContent).toBe("Série : Série A");
    } finally {
      await fake.close();
    }
  },
);
