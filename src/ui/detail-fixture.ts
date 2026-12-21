import { expect, vi } from "vitest";
import { FAKE_ACCOUNTS, startFakeXtream } from "../../scripts/fake-xtream.mjs";
import { CatalogCache } from "../store/cache";
import { Library } from "../store/library";
import { MemoryStorage } from "../store/memory-storage";
import type { App } from "./app";
import { ScreenStack, action, type Screen } from "./stack";

export function testLayer(label: string): Screen {
  const element = document.createElement("section");
  const button = action(label, () => {});
  element.append(button);
  return { element, show: () => button.focus(), handleKey: () => false };
}

export async function detailFixture() {
  const fake = await startFakeXtream();
  const root = document.createElement("main");
  document.body.replaceChildren(root);
  const storage = new MemoryStorage();
  const account = { server: fake.origin, ...FAKE_ACCOUNTS.a };
  const library = new Library(
    account,
    new CatalogCache(storage, "0123456789abcdef"),
  );
  const app: App = {
    stack: new ScreenStack(root),
    storage,
    version: "0.0.0",
    buildMark: undefined,
    account: { scope: "0123456789abcdef", account },
    library: () => library,
    restart() {},
    sessionRefused() {},
    signOut() {},
  };
  return { app, fake };
}

export function openFromPoster(app: App, detail: Screen) {
  const element = document.createElement("section");
  const first = action("Affiche 1", () => {});
  const poster = action("Affiche 2", () => app.stack.push(detail));
  element.append(first, poster);
  app.stack.push({
    element,
    show: () => poster.focus(),
    handleKey: () => false,
  });
  app.stack.handleKey("ok");
  expect(document.activeElement?.textContent).toBe("Annuler");
  return poster;
}

export async function expectFocus(label: string) {
  await vi.waitFor(() =>
    expect(document.activeElement?.textContent).toBe(label),
  );
}
