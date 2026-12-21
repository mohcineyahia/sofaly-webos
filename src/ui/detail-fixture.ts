import { expect, vi } from "vitest";
import { FAKE_ACCOUNTS, startFakeXtream } from "../../scripts/fake-xtream.mjs";
import { MemoryStorage } from "../store/memory-storage";
import type { App } from "./app";
import { ScreenStack, action, type Screen } from "./stack";

export async function detailFixture() {
  const fake = await startFakeXtream();
  const root = document.createElement("main");
  document.body.replaceChildren(root);
  const app: App = {
    stack: new ScreenStack(root),
    storage: new MemoryStorage(),
    version: "0.0.0",
    buildMark: undefined,
    account: {
      scope: "synthetic",
      account: { server: fake.origin, ...FAKE_ACCOUNTS.a },
    },
    restart() {},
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
