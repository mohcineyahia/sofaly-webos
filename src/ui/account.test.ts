// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  FAKE_ACCOUNTS,
  startFakeXtream,
  type FakeXtream,
} from "../../scripts/fake-xtream.mjs";
import { loadAccount, replaceAccount, scopeKey } from "../store/account";
import { MemoryStorage } from "../store/memory-storage";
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
const fields = () => [...container.querySelectorAll<HTMLElement>(".field")];
const keyButton = (text: string) =>
  [...container.querySelectorAll<HTMLElement>(".keyboard .key")].find(
    (key) => key.textContent === text,
  );
const warning = () => container.querySelector('[role="alertdialog"]');
const dialogText = () =>
  container.querySelector(".dialog-message")?.textContent;

function fill(index: number, text: string) {
  fields()[index].focus();
  fields()[index].click();
  for (const char of text) {
    if (!keyButton(char))
      (keyButton("Symboles") ?? keyButton("Lettres"))?.click();
    keyButton(char)?.click();
  }
  press("Escape");
}

/** Account A with a title reference shared with B, then the Account screen. */
async function onAccountScreen(storage = new MemoryStorage()) {
  const outcome = await replaceAccount(
    storage,
    { server: fake.origin, ...FAKE_ACCOUNTS.a },
    { confirm: async () => true },
  );
  if (outcome.status !== "switched") throw new Error(outcome.status);
  storage.setItem(scopeKey(outcome.active.scope, "favorites"), '["movie:15"]');
  container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage,
  });
  // Home caches the catalog first; then Account opens from the menu (Accueil, Films,
  // Séries, Historique, Favoris, Compte).
  await vi.waitFor(() => expect(focused().closest(".home-row")).not.toBeNull());
  press("ArrowLeft");
  for (let i = 0; i < 5; i++) press("ArrowDown");
  press("Enter");
  return { app, storage, snapshot: new Map(storage.data) };
}

/** Opens Replace and submits account B with `password`. */
function submitB(password: string) {
  press("Enter");
  fill(0, fake.origin);
  fill(1, FAKE_ACCOUNTS.b.username);
  fill(2, password);
  const submit = container.querySelector<HTMLElement>(".submit");
  submit?.focus();
  submit?.click();
}

test("Account offers Replace first, then Forget", async () => {
  await onAccountScreen();
  expect(container.querySelector(".account h1")?.textContent).toBe("Compte");
  expect(focused().textContent).toBe("Remplacer");
  press("ArrowDown");
  expect(focused().textContent).toBe("Oublier");
  press("ArrowUp");
  expect(focused().textContent).toBe("Remplacer");
});

test("Back at the warning after verification keeps A and returns to Account", async () => {
  const { app, storage, snapshot } = await onAccountScreen();
  submitB(FAKE_ACCOUNTS.b.password);
  await vi.waitFor(() => expect(warning()).not.toBeNull());
  expect(focused().textContent).toBe("Annuler");

  press("Escape");
  expect(warning()).toBeNull();
  await vi.waitFor(() =>
    expect(container.querySelector(".sign-in")).toBeNull(),
  );
  expect(focused().textContent).toBe("Remplacer");
  expect(storage.data).toEqual(snapshot);
  expect(app.account?.account.username).toBe(FAKE_ACCOUNTS.a.username);
});

test("a failed verification of B never warns and keeps A", async () => {
  const { app, storage, snapshot } = await onAccountScreen();
  submitB("wrong-pass");
  await vi.waitFor(() =>
    expect(dialogText()).toBe(
      "Le serveur a refusé l'accès avec ces identifiants.",
    ),
  );
  expect(warning()).toBeNull();
  press("Escape");
  press("Escape");
  expect(focused().textContent).toBe("Remplacer");
  expect(storage.data).toEqual(snapshot);
  expect(app.account?.account.username).toBe(FAKE_ACCOUNTS.a.username);
});

test("a failed save after consent is reported and keeps A", async () => {
  const { app, storage, snapshot } = await onAccountScreen();
  submitB(FAKE_ACCOUNTS.b.password);
  await vi.waitFor(() => expect(warning()).not.toBeNull());
  storage.failWrites = true;
  press("ArrowRight");
  press("Enter");
  await vi.waitFor(() =>
    expect(dialogText()).toBe(
      "Le compte n'a pas pu être enregistré sur ce téléviseur. Le compte actuel est conservé.",
    ),
  );
  expect(storage.data).toEqual(snapshot);
  expect(app.account?.account.username).toBe(FAKE_ACCOUNTS.a.username);
  expect(loadAccount(storage)?.account.username).toBe(FAKE_ACCOUNTS.a.username);
});

test("a confirmed replacement switches to B and clears A's data", async () => {
  const { app, storage } = await onAccountScreen();
  submitB(FAKE_ACCOUNTS.b.password);
  await vi.waitFor(() => expect(warning()).not.toBeNull());
  press("ArrowRight");
  press("Enter");
  await vi.waitFor(() =>
    expect(app.account?.account.username).toBe(FAKE_ACCOUNTS.b.username),
  );
  expect(container.querySelector(".account")).toBeNull();
  expect(container.querySelector(".home")).not.toBeNull();
  // Only B's own record remains; B's Home may already be caching B's lists.
  const scope = app.account!.scope;
  expect(
    [...storage.data.keys()].filter(
      (key) => !key.startsWith(`sofaly.${scope}.`),
    ),
  ).toEqual(["sofaly.account"]);
  expect(loadAccount(storage)?.account.username).toBe(FAKE_ACCOUNTS.b.username);
});

test("Forget warns with Cancel focused, then clears everything", async () => {
  const { app, storage, snapshot } = await onAccountScreen();
  press("ArrowDown");
  press("Enter");
  expect(warning()?.textContent).toContain("Oublier le compte ?");
  const labelledBy = warning()?.getAttribute("aria-labelledby") ?? "";
  expect(document.getElementById(labelledBy)?.textContent).toBe(
    "Oublier le compte ?",
  );
  expect(warning()?.getAttribute("aria-describedby")).toBeTruthy();
  expect(focused().textContent).toBe("Annuler");
  press("Escape");
  expect(focused().textContent).toBe("Oublier");
  expect(storage.data).toEqual(snapshot);

  press("Enter");
  press("ArrowRight");
  press("Enter");
  await vi.waitFor(() =>
    expect(container.querySelector(".signed-out")).not.toBeNull(),
  );
  expect(app.account).toBeNull();
  expect(storage.data.size).toBe(0);
});

test("a Forget whose data cleanup fails signs out, reports it and offers a retry", async () => {
  class Sticky extends MemoryStorage {
    sticky = true;
    removeItem(key: string) {
      if (this.sticky && key !== "sofaly.account") return;
      super.removeItem(key);
    }
  }
  const { app, storage } = await onAccountScreen(new Sticky());
  press("ArrowDown");
  press("Enter");
  press("ArrowRight");
  press("Enter");
  await vi.waitFor(() =>
    expect(container.querySelector(".signed-out")).not.toBeNull(),
  );
  expect(app.account).toBeNull();
  expect(container.querySelector(".status-message")?.textContent).toBe(
    "Le compte est oublié, mais certaines de ses données n'ont pas pu être effacées de ce téléviseur.",
  );
  expect(focused().textContent).toBe("Se connecter");
  press("ArrowDown");
  expect(focused().textContent).toBe("Réessayer");

  (storage as Sticky).sticky = false;
  press("Enter");
  expect(container.querySelector(".status-message")).toBeNull();
  expect(focused().textContent).toBe("Se connecter");
  expect(storage.data.size).toBe(0);
});

test("a failed Forget is reported without claiming removal", async () => {
  class Stubborn extends MemoryStorage {
    removeItem() {
      throw new DOMException("denied", "SecurityError");
    }
  }
  const { app, storage, snapshot } = await onAccountScreen(new Stubborn());
  press("ArrowDown");
  press("Enter");
  press("ArrowRight");
  press("Enter");
  await vi.waitFor(() =>
    expect(container.querySelector(".status-message")?.textContent).toBe(
      "Le compte n'a pas pu être oublié. Il reste configuré sur ce téléviseur.",
    ),
  );
  expect(container.querySelector(".account")).not.toBeNull();
  expect(app.account).not.toBeNull();
  expect(storage.data).toEqual(snapshot);
});
