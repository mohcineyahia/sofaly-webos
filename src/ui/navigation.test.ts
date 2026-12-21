// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  FAKE_ACCOUNTS,
  startFakeXtream,
  type FakeXtream,
} from "../../scripts/fake-xtream.mjs";
import { replaceAccount } from "../store/account";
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

test("Home opens a section, a poster opens its detail, and Back retraces each level", async () => {
  const { app, press } = await signedIn();
  expect(focused()).toBe("Films");
  press("ok");
  await settle("Tout");
  press("down", "right", "ok");
  await settle("Lire");
  expect(document.body.textContent).toContain("Agent A");
  press("back");
  expect((document.activeElement as HTMLElement).dataset.index).toBe("1");
  press("back", "back");
  expect(focused()).toBe("Films");
  expect(app.stack.depth).toBe(1);
});

test("a series poster opens its seasons", async () => {
  const { press } = await signedIn();
  press("right", "ok");
  await settle("Tout");
  press("down", "ok");
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("Saison 1"),
  );
});

test("a refused session requires sign-in but keeps the saved account and its data", async () => {
  const { app, storage, press } = await signedIn();
  const saved = storage.getItem("sofaly.account");
  // A 403 would fail the CORS preflight in this test DOM; the auth flag is an explicit refusal too.
  fake.override("get_vod_streams", { body: { user_info: { auth: 0 } } });
  press("ok");
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain(
      "Le serveur a refusé l'accès au compte enregistré",
    ),
  );
  expect(app.account).toBeNull();
  expect(app.stack.depth).toBe(1);
  expect(storage.getItem("sofaly.account")).toBe(saved);
  expect(focused()).toBe("Se connecter");

  fake.override();
  press("down", "ok");
  expect(app.account).not.toBeNull();
  expect(focused()).toBe("Films");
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
