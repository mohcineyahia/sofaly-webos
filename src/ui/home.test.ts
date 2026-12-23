// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vitest";
import type { App } from "./app";
import { home, type HomeOptions } from "./home";
import type { Key } from "./keys";
import { action, ScreenStack, type Screen } from "./stack";

let app: App;

beforeEach(() => {
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  app = {
    stack: new ScreenStack(root),
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    version: "1.0.0",
    buildMark: undefined,
    account: null,
    restart() {},
  } as unknown as App;
});

function child(name: string): Screen {
  const element = document.createElement("section");
  element.append(action(name, () => {}));
  return {
    element,
    show: () => element.querySelector("button")?.focus(),
    handleKey: () => false,
  };
}

function start(options?: HomeOptions) {
  app.stack.push(home(app, options));
  return (key: Key) => app.stack.handleKey(key);
}

const focused = () => document.activeElement?.textContent;

test("a fresh visit focuses Movies, and Left/Right chooses a section without wrapping", () => {
  const press = start();
  expect(focused()).toBe("Films");
  expect(press("right")).toBe(true);
  expect(focused()).toBe("Séries");
  expect(press("right")).toBe(false);
  expect(press("up")).toBe(false);
});

test("Left of the first entry opens the menu on Home, and Right leaves it", () => {
  const openSection = vi.fn((_app: App, section: string) => child(section));
  const press = start({ openSection });
  const inMenu = () =>
    document.querySelector(".rail")?.contains(document.activeElement);
  expect(press("left")).toBe(true);
  expect(focused()).toBe("Accueil");
  expect(document.activeElement?.getAttribute("aria-current")).toBe("page");
  expect(press("up")).toBe(false);
  press("down");
  press("ok");
  expect(openSection).toHaveBeenCalledWith(app, "movies");
  press("back");
  expect(focused()).toBe("Films");
  expect(inMenu()).toBe(true);
  expect(press("right")).toBe(true);
  expect(focused()).toBe("Films");
  expect(inMenu()).toBe(false);
});

test("Down enters the secondary row and Up returns to the previously focused section", () => {
  const press = start();
  press("right");
  expect(press("down")).toBe(true);
  expect(focused()).toBe("Compte");
  expect(document.querySelector(".is-current")?.textContent).toBe("Séries");
  expect(press("down")).toBe(false);
  expect(press("up")).toBe(true);
  expect(focused()).toBe("Séries");
  expect(document.querySelector(".is-current")).toBeNull();
});

test("OK opens the focused section, and Back restores it", () => {
  const openSection = vi.fn((_app: App, section: string) => child(section));
  const press = start({ openSection });
  press("right");
  press("ok");
  expect(openSection).toHaveBeenCalledWith(app, "series");
  expect(app.stack.depth).toBe(2);
  expect(press("back")).toBe(true);
  expect(focused()).toBe("Séries");
});

test("Back from a secondary entry restores that entry", () => {
  const openAccount = vi.fn(() => child("Remplacer"));
  const press = start({ openAccount });
  press("down");
  press("ok");
  expect(focused()).toBe("Remplacer");
  press("back");
  expect(focused()).toBe("Compte");
  press("up");
  expect(focused()).toBe("Films");
});

test("native focus changes (Tab on a PC) update the remembered entry", () => {
  const openSection = vi.fn((_app: App, section: string) => child(section));
  const press = start({ openSection });
  const buttons = [...document.querySelectorAll<HTMLElement>(".home button")];
  buttons[1].focus();
  press("ok");
  press("back");
  expect(focused()).toBe("Séries");
  buttons[2].focus();
  expect(press("up")).toBe(true);
  expect(focused()).toBe("Séries");
});

test("Back on Home is left to the platform", () => {
  const press = start();
  expect(press("back")).toBe(false);
  expect(app.stack.depth).toBe(1);
});

test("Back in the Home menu closes it first, then is left to the platform", () => {
  const press = start();
  press("left");
  expect(focused()).toBe("Accueil");
  expect(press("back")).toBe(true);
  expect(focused()).toBe("Films");
  expect(press("back")).toBe(false);
});

test("an unwired entry opens a placeholder that Back closes", () => {
  const press = start();
  press("ok");
  expect(document.querySelector(".home-placeholder h1")?.textContent).toBe(
    "Films",
  );
  expect(focused()).toBe("Retour");
  press("ok");
  expect(app.stack.depth).toBe(1);
  expect(focused()).toBe("Films");
});

test("only http(s) artwork is used as the blurred backdrop", () => {
  start({ backdrop: "https://art.invalid/poster.jpg" });
  expect(
    document.querySelector<HTMLElement>(".home-backdrop")?.style
      .backgroundImage,
  ).toContain("https://art.invalid/poster.jpg");
  app.stack.reset(home(app, { backdrop: "javascript:alert(1)" }));
  expect(document.querySelector(".home-backdrop")).toBeNull();
});
