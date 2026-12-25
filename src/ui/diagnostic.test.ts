// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  FAKE_ACCOUNTS,
  startFakeXtream,
  type FakeXtream,
} from "../../scripts/fake-xtream.mjs";
import {
  fetchLatestRelease,
  isNewer,
  LATEST_RELEASE_URL,
  type Release,
} from "../api/releases";
import { replaceAccount, scopeKey } from "../store/account";
import { CatalogCache } from "../store/cache";
import { Library } from "../store/library";
import { MemoryStorage } from "../store/memory-storage";
import { diagnostic, storageUse } from "./diagnostic";
import { startShell } from "./shell";

let fake: FakeXtream;
let container: HTMLElement;

beforeAll(async () => {
  fake = await startFakeXtream();
});
afterAll(() => fake.close());
afterEach(() => fake.override());

function press(key: string) {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key, cancelable: true }),
  );
}

const focused = () => document.activeElement as HTMLElement;
const facts = () =>
  Object.fromEntries(
    [...container.querySelectorAll(".diagnostic-fact")].map((row) => [
      row.querySelector("dt")?.textContent,
      row.querySelector("dd")?.textContent,
    ]),
  );

/** Account A on Home, with `release` as the latest published release. */
async function onHome(
  release: () => Promise<Release | null> = async () => null,
  persistent = true,
) {
  const storage = new MemoryStorage();
  const outcome = await replaceAccount(
    storage,
    { server: fake.origin, ...FAKE_ACCOUNTS.a },
    { confirm: async () => true },
  );
  if (outcome.status !== "switched") throw new Error(outcome.status);
  container = document.createElement("div");
  document.body.replaceChildren(container);
  const fetchRelease = vi.fn(release);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: "CI 7.1",
    storage,
    persistent,
    fetchLatestRelease: fetchRelease,
  });
  await vi.waitFor(() => expect(focused().closest(".home-row")).not.toBeNull());
  return { app, storage, fetchRelease };
}

test("compares release versions numerically", () => {
  expect(isNewer("1.0.1", "1.0.0")).toBe(true);
  expect(isNewer("1.10.0", "1.9.9")).toBe(true);
  expect(isNewer("2.0.0", "10.0.0")).toBe(false);
  expect(isNewer("1.0.0", "1.0.0")).toBe(false);
  expect(isNewer("1.0", "0.9.0")).toBe(false);
});

test("the release check reads the public API and stays quiet on failure", async () => {
  const answer = (body: unknown, status = 200) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));
  const ok = answer({ tag_name: "v1.2.3" });
  expect(await fetchLatestRelease(ok)).toEqual({
    version: "1.2.3",
    tag: "v1.2.3",
  });
  expect(ok).toHaveBeenCalledWith(
    LATEST_RELEASE_URL,
    expect.objectContaining({ credentials: "omit" }),
  );
  expect(await fetchLatestRelease(answer({}, 404))).toBeNull();
  expect(await fetchLatestRelease(answer({ tag_name: "1.2.3" }))).toBeNull();
  expect(
    await fetchLatestRelease(answer({ tag_name: "v1.2.3; rm -rf" })),
  ).toBeNull();
  const offline = vi.fn(async () => {
    throw new TypeError("Failed to fetch");
  });
  expect(await fetchLatestRelease(offline)).toBeNull();
  const hanging = vi.fn(
    (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(new Error())),
      ),
  );
  expect(await fetchLatestRelease(hanging, 10)).toBeNull();
});

test("Diagnostic opens from the menu, reports health and Back closes it", async () => {
  const { app } = await onHome();
  press("ArrowLeft");
  // Accueil, Films, Séries, Historique, Favoris, Compte, Langues, Diagnostic.
  for (let i = 0; i < 7; i++) press("ArrowDown");
  expect(focused().textContent).toBe("Diagnostic");
  press("Enter");

  expect(container.querySelector(".diagnostic h1")?.textContent).toBe(
    "Diagnostic",
  );
  expect(focused().textContent).toBe("Vérifier à nouveau");
  await vi.waitFor(() => expect(facts().Serveur).toBe("Joignable"));
  const shown = facts();
  expect(shown.Compte).toBe("Actif");
  expect(shown.Version).toBe("1.0.0 (CI 7.1)");
  expect(shown.Catalogue).toMatch(/^Actualisé le \d+ \S+ à \d\d:\d\d$/);
  expect(shown.Stockage).toMatch(
    /^[\d,]+ (Ko|Mo) · catalogue [\d,]+ (Ko|Mo) sur 2 Mo$/,
  );
  expect(container.textContent).not.toContain(fake.origin);
  expect(container.textContent).not.toContain(FAKE_ACCOUNTS.a.username);
  expect(container.querySelector(".diagnostic-update")).toHaveProperty(
    "hidden",
    true,
  );

  press("Escape");
  expect(container.querySelector(".diagnostic")).toBeNull();
  expect(app.stack.top?.element.classList.contains("home")).toBe(true);
});

test("Diagnostic reports an unreachable server and a refused account", async () => {
  const { app } = await onHome();
  fake.override("get_vod_categories", { status: 503 });
  app.stack.push(diagnostic(app));
  await vi.waitFor(() => expect(facts().Serveur).toBe("Injoignable"));
  expect(facts().Compte).toBe("Inconnu");

  fake.override("get_vod_categories", { body: { user_info: { auth: 0 } } });
  press("Enter");
  expect(facts().Serveur).toBe("Vérification…");
  await vi.waitFor(() => expect(facts().Compte).toBe("Refusé par le serveur"));
  expect(facts().Serveur).toBe("Joignable");
});

test("a newer release shows on Home and with the PC command on Diagnostic", async () => {
  const { app, fetchRelease } = await onHome(async () => ({
    version: "1.1.0",
    tag: "v1.1.0",
  }));
  await vi.waitFor(() =>
    expect(container.querySelector(".home-version")?.textContent).toBe(
      "Version 1.0.0 (CI 7.1) · 1.1.0 disponible, voir Diagnostic",
    ),
  );
  app.stack.push(diagnostic(app));
  await vi.waitFor(() =>
    expect(container.querySelector(".diagnostic-command")?.textContent).toBe(
      "npm run install:release -- v1.1.0",
    ),
  );
  // Home and Diagnostic share one check per session; Check again asks again.
  expect(fetchRelease).toHaveBeenCalledTimes(1);
  press("Enter");
  expect(fetchRelease).toHaveBeenCalledTimes(2);
});

test("the same or an older release adds nothing", async () => {
  const { app } = await onHome(async () => ({
    version: "1.0.0",
    tag: "v1.0.0",
  }));
  app.stack.push(diagnostic(app));
  await vi.waitFor(() => expect(facts().Serveur).toBe("Joignable"));
  expect(container.querySelector(".home-version")?.textContent).toBe(
    "Version 1.0.0 (CI 7.1)",
  );
  expect(container.querySelector(".diagnostic-update")).toHaveProperty(
    "hidden",
    true,
  );
});

test("a session kept in memory says nothing is kept", async () => {
  const { app } = await onHome(undefined, false);
  app.stack.push(diagnostic(app));
  expect(facts().Stockage).toBe(
    "En mémoire seulement : rien n'est conservé à la fermeture",
  );
});

test("storage use counts Sofaly keys and the account's catalog cache", () => {
  const storage = new MemoryStorage();
  const scope = "0123456789abcdef";
  storage.setItem(scopeKey(scope, "cache.movies.titles"), "x".repeat(100));
  storage.setItem(scopeKey(scope, "favorites"), "[]");
  storage.setItem("other.app", "y".repeat(1000));
  const cacheKey = scopeKey(scope, "cache.movies.titles").length;
  const favoritesKey = scopeKey(scope, "favorites").length;
  expect(storageUse(storage, scope)).toEqual({
    total: cacheKey + 100 + favoritesKey + 2,
    catalog: cacheKey + 100,
  });
});

test("an out-of-range cached date reads as no refresh", () => {
  const storage = new MemoryStorage();
  const scope = "0123456789abcdef";
  const entry = (savedAt: number) =>
    JSON.stringify({ data: { items: [], omitted: 0 }, savedAt });
  storage.setItem(scopeKey(scope, "cache.movies.titles"), entry(8.64e15 + 1));
  const library = new Library(
    { server: "http://127.0.0.1:9", username: "u", password: "p" },
    new CatalogCache(storage, scope),
  );
  expect(library.lastRefresh()).toBeNull();
  storage.setItem(scopeKey(scope, "cache.series.titles"), entry(1_000));
  expect(
    new Library(
      { server: "http://127.0.0.1:9", username: "u", password: "p" },
      new CatalogCache(storage, scope),
    ).lastRefresh(),
  ).toBe(1_000);
});

test("Home follows a release found by Check again", async () => {
  let latest: Release | null = null;
  const { app } = await onHome(async () => latest);
  app.stack.push(diagnostic(app));
  latest = { version: "1.1.0", tag: "v1.1.0" };
  press("Enter");
  await vi.waitFor(() =>
    expect(container.querySelector(".diagnostic-command")).not.toBeNull(),
  );
  press("Escape");
  await vi.waitFor(() =>
    expect(container.querySelector(".home-version")?.textContent).toBe(
      "Version 1.0.0 (CI 7.1) · 1.1.0 disponible, voir Diagnostic",
    ),
  );
});

test("a late first check cannot erase a newer result on Home", async () => {
  let settleFirst: (release: Release | null) => void = () => {};
  const first = new Promise<Release | null>(
    (resolve) => (settleFirst = resolve),
  );
  let calls = 0;
  const { app } = await onHome(() =>
    ++calls === 1
      ? first
      : Promise.resolve({ version: "1.1.0", tag: "v1.1.0" }),
  );
  app.stack.push(diagnostic(app));
  press("Enter");
  press("Escape");
  const line = () => container.querySelector(".home-version")?.textContent;
  const notice = "Version 1.0.0 (CI 7.1) · 1.1.0 disponible, voir Diagnostic";
  await vi.waitFor(() => expect(line()).toBe(notice));
  settleFirst(null);
  await first;
  await Promise.resolve();
  expect(line()).toBe(notice);
});
