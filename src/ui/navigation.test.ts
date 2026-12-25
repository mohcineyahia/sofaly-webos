// @vitest-environment happy-dom
import { setLocale } from "./i18n";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  FAKE_ACCOUNTS,
  startFakeXtream,
  type FakeXtream,
} from "../../scripts/fake-xtream.mjs";
import { replaceAccount, scopeKey } from "../store/account";
import { readLanguages, saveLanguages } from "../store/languages";
import { MemoryStorage } from "../store/memory-storage";
import type { Key } from "./keys";
import { startShell } from "./shell";

let fake: FakeXtream;
beforeAll(async () => {
  fake = await startFakeXtream();
});
afterEach(() => fake.override());
afterAll(() => fake.close());

async function signedIn() {
  const storage = new MemoryStorage();
  await replaceAccount(
    storage,
    { server: fake.origin, ...FAKE_ACCOUNTS.a },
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
  const press = (...keys: Key[]) => keys.map((key) => app.stack.handleKey(key));
  return { app, storage, press };
}

const focused = () => document.activeElement?.textContent;
const settle = (label: string) =>
  vi.waitFor(() => expect(focused()).toBe(label));
// Home opens on the first poster of its first row.
const settleHome = () =>
  vi.waitFor(() =>
    expect(document.activeElement?.closest(".home-row")).toBeTruthy(),
  );

test("a Home poster and a section poster open their detail, and Back retraces each level", async () => {
  const { app, press } = await signedIn();
  await settleHome();
  const poster = focused();
  press("ok");
  await settle("Lire");
  press("back");
  expect(focused()).toBe(poster);

  press("left", "down");
  expect(focused()).toBe("Films");
  press("ok");
  await settle("Tout");
  press("right", "right", "ok");
  await settle("Lire");
  expect(document.body.textContent).toContain("Agent A");
  press("back");
  expect((document.activeElement as HTMLElement).dataset.index).toBe("1");
  press("back", "back");
  expect(focused()).toBe("Films");
  expect(app.stack.depth).toBe(1);
});

test("the section menu switches sections without stacking them and leads Home", async () => {
  const { app, press } = await signedIn();
  await settleHome();
  press("left", "down", "ok");
  await settle("Tout");
  press("up");
  expect(focused()).toBe("Séries");
  press("ok");
  await vi.waitFor(() =>
    expect(document.querySelector(".section h1")?.textContent).toBe("Séries"),
  );
  await settle("Tout");
  expect(app.stack.depth).toBe(2);
  press("back");
  expect(app.stack.depth).toBe(1);
  expect(focused()).toBe("Films");
  press("ok");
  await settle("Tout");
  press("up", "up", "up");
  expect(focused()).toBe("Accueil");
  press("ok");
  expect(app.stack.depth).toBe(1);
});

test("a series poster opens its seasons", async () => {
  const { press } = await signedIn();
  await settleHome();
  press("left", "down", "down", "ok");
  await settle("Tout");
  press("right", "ok");
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("Saison 1"),
  );
});

test("language defaults are picked in a sheet, saved explicitly, and Back discards later edits", async () => {
  const { app, storage, press } = await signedIn();
  const scope = app.account!.scope;
  const value = () =>
    document.activeElement?.querySelector(".setting-value")?.textContent;
  // The interface language comes first; the audio default is the second row.
  const openLanguages = () =>
    press("left", "down", "down", "down", "down", "down", "down", "ok", "down");
  await settleHome();
  openLanguages();
  expect(value()).toBe("Français");
  expect(press("left", "right")).toEqual([false, false]);
  press("ok");
  expect(focused()).toBe("Français");
  expect(document.activeElement?.getAttribute("aria-pressed")).toBe("true");
  press("down", "ok");
  expect(value()).toBe("Anglais");
  press("down", "ok");
  expect(focused()).toBe("Désactivés");
  press("down", "back");
  expect(value()).toBe("Désactivés");
  press("ok", "down", "ok");
  expect(value()).toBe("Français");
  press("down", "ok");
  expect(focused()).toBe("Langues");
  expect(readLanguages(storage, scope).value).toEqual({
    audio: "en",
    subtitles: "fr",
  });
  app.restart();
  await settleHome();
  openLanguages();
  expect(value()).toBe("Anglais");
  press("ok", "up", "ok");
  expect(value()).toBe("Français");
  press("back");
  expect(focused()).toBe("Langues");
  press("ok", "down");
  expect(value()).toBe("Anglais");
  press("down");
  expect(value()).toBe("Français");
});

test("only French and English are offered, and a language saved from the older list shows as-is until changed", async () => {
  const { app, storage, press } = await signedIn();
  const scope = app.account!.scope;
  saveLanguages(storage, scope, { audio: "es", subtitles: "de" });
  const value = () =>
    document.activeElement?.querySelector(".setting-value")?.textContent;
  const options = () =>
    [...document.querySelectorAll(".sheet-list .action")].map(
      (option) => option.textContent,
    );
  await settleHome();
  press("left", "down", "down", "down", "down", "down", "down", "ok", "down");
  expect(value()).toBe("Espagnol");
  press("ok");
  expect(options()).toEqual(["Français", "Anglais"]);
  expect(document.querySelector('.sheet-list [aria-pressed="true"]')).toBe(
    null,
  );
  expect(focused()).toBe("Français");
  press("back");
  expect(value()).toBe("Espagnol");
  press("down");
  expect(value()).toBe("Allemand");
  press("ok");
  expect(options()).toEqual(["Désactivés", "Français", "Anglais"]);
  press("down", "down", "ok");
  expect(value()).toBe("Anglais");
  press("down", "ok");
  expect(focused()).toBe("Langues");
  expect(readLanguages(storage, scope).value).toEqual({
    audio: "es",
    subtitles: "en",
  });
});
test("the interface language is this TV's, applies from Home and survives a restart", async () => {
  const { app, storage, press } = await signedIn();
  const value = () =>
    document.activeElement?.querySelector(".setting-value")?.textContent;
  const rail = () =>
    [...document.querySelectorAll(".home .rail-label")].map(
      (label) => label.textContent,
    );
  try {
    await settleHome();
    press("left", "down", "down", "down", "down", "down", "down", "ok");
    expect(value()).toBe("Français");
    press("ok", "down", "ok");
    expect(value()).toBe("English");
    // Nothing changes before Enregistrer.
    expect(document.querySelector(".language-settings h1")?.textContent).toBe(
      "Langues",
    );
    press("down", "down", "down", "ok");
    expect(app.stack.depth).toBe(1);
    expect(rail()).toEqual([
      "Search",
      "Home",
      "Films",
      "Series",
      "History",
      "Favorites",
      "Account",
      "Languages",
      "Diagnostics",
    ]);
    expect(document.documentElement.lang).toBe("en");
    // Another account on this TV would read the same choice: it is not scoped.
    expect(storage.getItem("sofaly.interfaceLanguage")).toBe("en");
    app.restart();
    await settleHome();
    expect(rail()).toContain("Languages");
    press("left", "down", "down", "down", "down", "down", "down", "ok");
    expect(document.querySelector(".language-settings h1")?.textContent).toBe(
      "Languages",
    );
    expect(value()).toBe("English");
    press("ok", "up", "ok", "down", "down", "down", "ok");
    expect(rail()).toContain("Langues");
    expect(storage.getItem("sofaly.interfaceLanguage")).toBe("fr");
  } finally {
    setLocale("fr");
  }
});

test("a failed save of the defaults undoes the new interface language", async () => {
  const { storage, press } = await signedIn();
  await settleHome();
  press("left", "down", "down", "down", "down", "down", "down", "ok");
  press("ok", "down", "ok");
  const write = storage.setItem.bind(storage);
  storage.setItem = (key: string, value: string) => {
    if (key.endsWith("languages")) throw new Error("full");
    write(key, value);
  };
  press("down", "down", "down", "ok");
  expect(
    document.querySelector(".language-settings .status-message")?.textContent,
  ).toBe("Échec de l’enregistrement : les anciens choix sont conservés.");
  expect(storage.getItem("sofaly.interfaceLanguage")).toBe("fr");
  expect(document.documentElement.lang).not.toBe("en");
});

test("a failed save of the interface language keeps the defaults unsaved", async () => {
  const { app, storage, press } = await signedIn();
  const scope = app.account!.scope;
  await settleHome();
  press("left", "down", "down", "down", "down", "down", "down", "ok");
  press("ok", "down", "ok", "down", "ok", "down", "ok");
  const write = storage.setItem.bind(storage);
  storage.setItem = (key: string, value: string) => {
    if (key === "sofaly.interfaceLanguage") throw new Error("full");
    write(key, value);
  };
  press("down", "down", "ok");
  expect(
    document.querySelector(".language-settings .status-message")?.textContent,
  ).toBe("Échec de l’enregistrement : les anciens choix sont conservés.");
  expect(readLanguages(storage, scope).value.audio).toBe("fr");
});

test("saving again after a failed rollback stores the interface language shown", async () => {
  const { storage, press } = await signedIn();
  await settleHome();
  press("left", "down", "down", "down", "down", "down", "down", "ok");
  press("ok", "down", "ok");
  const write = storage.setItem.bind(storage);
  storage.setItem = (key: string, value: string) => {
    if (key.endsWith("languages")) throw new Error("full");
    if (key === "sofaly.interfaceLanguage" && value === "fr")
      throw new Error("full");
    write(key, value);
  };
  press("down", "down", "down", "ok");
  expect(storage.getItem("sofaly.interfaceLanguage")).toBe("en");
  expect(document.documentElement.lang).not.toBe("en");
  storage.setItem = write;
  press("up", "up", "up", "ok", "up", "ok", "down", "down", "down", "ok");
  expect(storage.getItem("sofaly.interfaceLanguage")).toBe("fr");
  expect(document.documentElement.lang).not.toBe("en");
});

function snapshot(storage: MemoryStorage) {
  const entries: Record<string, string | null> = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key) entries[key] = storage.getItem(key);
  }
  return entries;
}

test("a refused session requires sign-in, stops pending requests and keeps the saved account and its data", async () => {
  const { app, storage, press } = await signedIn();
  await settleHome();
  const scope = app.account?.scope;
  const library = app.library();
  fake.override("get_series", { delayMs: 300 });
  const requests = fake.received("get_series");
  const pending = library
    .load("series", { refresh: true })
    .catch((error: unknown) => error);
  await vi.waitFor(() =>
    expect(fake.received("get_series")).toBeGreaterThan(requests),
  );
  const before = snapshot(storage);
  expect(Object.keys(before).some((key) => key.endsWith("movies.titles"))).toBe(
    true,
  );
  // A 403 would fail the CORS preflight in this test DOM; the auth flag is an explicit refusal too.
  fake.override("get_vod_info", { body: { user_info: { auth: 0 } } });
  press("ok");
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain(
      "Le serveur a refusé l'accès au compte enregistré",
    ),
  );
  expect(app.account).toBeNull();
  expect(app.stack.depth).toBe(1);
  expect(focused()).toBe("Se connecter");
  expect(await pending).toMatchObject({ kind: "canceled" });
  await new Promise((resolve) => setTimeout(resolve, 400));
  // Only the refusal marker is added; the account record and its data are untouched.
  expect(snapshot(storage)).toEqual({
    ...before,
    [scopeKey(scope ?? "", "refused")]: "1",
  });
});

test("a refused account stays signed out after a relaunch until Retry confirms it", async () => {
  // Home's own catalog request meets the refusal.
  fake.override("get_vod_streams", { body: { user_info: { auth: 0 } } });
  const { app, storage } = await signedIn();
  const scope = app.account?.scope ?? "";
  await settle("Se connecter");

  const relaunch = () => {
    const container = document.createElement("div");
    document.body.replaceChildren(container);
    return startShell(container, {
      version: "1.0.0",
      buildMark: undefined,
      storage,
    }).app;
  };
  fake.override();
  const requests = fake.received("get_vod_streams");
  const next = relaunch();
  expect(next.account).toBeNull();
  expect(document.querySelector(".home")).toBeNull();
  expect(focused()).toBe("Se connecter");
  expect(document.body.textContent).toContain("Réessayer");
  expect(fake.received("get_vod_streams")).toBe(requests);

  next.stack.handleKey("down");
  next.stack.handleKey("ok");
  await settleHome();
  expect(next.account?.scope).toBe(scope);
  expect(storage.getItem(scopeKey(scope, "refused"))).toBeNull();
  expect(relaunch().account?.scope).toBe(scope);
});

test("a refusal under a full quota still keeps the account signed out after a relaunch", async () => {
  const { app, storage, press } = await signedIn();
  const scope = app.account?.scope ?? "";
  await settleHome();
  storage.setItem(scopeKey(scope, "history"), '{"movie:15":120}');
  storage.quota = [...storage.data].reduce(
    (used, [key, value]) => used + key.length + value.length,
    0,
  );
  fake.override("get_vod_info", { body: { user_info: { auth: 0 } } });
  press("ok");
  await settle("Se connecter");

  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const next = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage,
  }).app;
  expect(next.account).toBeNull();
  expect(document.body.textContent).toContain("Réessayer");
  expect(storage.getItem(scopeKey(scope, "history"))).not.toBeNull();
});

test("Retry restores the saved account only once the server confirms it", async () => {
  fake.override("get_vod_streams", { body: { user_info: { auth: 0 } } });
  const { app, storage, press } = await signedIn();
  const scope = app.account?.scope;
  await settle("Se connecter");

  fake.override("get_vod_categories", { body: { user_info: { auth: 0 } } });
  press("down", "ok");
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain(
      "Le serveur a refusé l'accès au compte enregistré",
    ),
  );
  expect(app.account).toBeNull();

  fake.override();
  press("ok");
  expect(app.account).toBeNull();
  await settleHome();
  expect(app.account?.scope).toBe(scope);
  expect(storage.getItem("sofaly.account")).not.toBeNull();
});

test("opening sign-in during a Retry check cancels the check", async () => {
  fake.override("get_vod_streams", { body: { user_info: { auth: 0 } } });
  const { app, press } = await signedIn();
  await settle("Se connecter");

  fake.override("get_vod_categories", { delayMs: 300 });
  press("down", "ok");
  expect(focused()).toBe("Annuler");
  press("up", "ok");
  expect(document.querySelector(".sign-in")).not.toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(document.querySelector(".sign-in")).not.toBeNull();
  expect(app.account).toBeNull();

  press("back");
  expect(focused()).toBe("Se connecter");
  expect(document.body.textContent).toContain("Réessayer");
});

test("signing out closes the account's catalog access", async () => {
  const { app } = await signedIn();
  const library = app.library();
  const close = vi.spyOn(library, "close");
  app.signOut();
  expect(close).toHaveBeenCalledOnce();
  expect(app.account).toBeNull();
  expect(focused()).toBe("Se connecter");
});
