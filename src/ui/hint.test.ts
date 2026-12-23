// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryStorage } from "../store/memory-storage";
import { BlockageHint } from "./hint";
import { testLayer } from "./detail-fixture";
import { startShell } from "./shell";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Presses an ineffective key every second for `seconds`. */
function stuck(hint: BlockageHint, seconds: number) {
  for (let i = 0; i < seconds; i++) {
    hint.record(false);
    vi.advanceTimersByTime(1_000);
  }
}

test("the hint shows after 10 s of ineffective presses, not before", () => {
  const hint = new BlockageHint();
  stuck(hint, 10);
  expect(hint.visible).toBe(false);
  hint.record(false);
  expect(hint.visible).toBe(true);
  expect(hint.element.textContent).toContain("OK");
});

test("an effective key hides the hint and resets the timer", () => {
  const hint = new BlockageHint();
  stuck(hint, 11);
  expect(hint.visible).toBe(true);
  hint.record(true);
  expect(hint.visible).toBe(false);
  stuck(hint, 10);
  expect(hint.visible).toBe(false);
});

test("a long pause ends the streak: idling is not blockage", () => {
  const hint = new BlockageHint();
  hint.record(false);
  vi.advanceTimersByTime(30_000);
  hint.record(false);
  expect(hint.visible).toBe(false);
});

function press(key: string) {
  const event = new KeyboardEvent("keydown", { key, cancelable: true });
  document.dispatchEvent(event);
  return event;
}

test("in the shell the hint never takes focus or intercepts Back", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  app.stack.push(testLayer("Titre"));
  const focus = document.activeElement;
  for (let i = 0; i <= 10; i++) {
    press("ArrowUp");
    vi.advanceTimersByTime(1_000);
  }
  const hint = container.querySelector<HTMLElement>(".blockage-hint");
  expect(hint?.hidden).toBe(false);
  expect(document.activeElement).toBe(focus);

  expect(press("Escape").defaultPrevented).toBe(true);
  expect(app.stack.depth).toBe(1);
  expect(hint?.hidden).toBe(true);
});

test("repeated OK on an element without an action still counts as blockage", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  const element = document.createElement("section");
  const title = document.createElement("h1");
  title.tabIndex = -1;
  element.append(title);
  app.stack.push({
    element,
    show: () => title.focus(),
    handleKey: () => false,
  });
  for (let i = 0; i <= 10; i++) {
    press("Enter");
    vi.advanceTimersByTime(1_000);
  }
  expect(container.querySelector<HTMLElement>(".blockage-hint")?.hidden).toBe(
    false,
  );
});

test("OK handled on a slider counts as an action, not blockage", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  const element = document.createElement("section");
  const slider = document.createElement("div");
  slider.tabIndex = -1;
  slider.setAttribute("role", "slider");
  element.append(slider);
  app.stack.push({
    element,
    show: () => slider.focus(),
    handleKey: (key) => key === "ok",
  });
  for (let i = 0; i <= 10; i++) {
    press("Enter");
    vi.advanceTimersByTime(1_000);
  }
  expect(container.querySelector<HTMLElement>(".blockage-hint")?.hidden).toBe(
    true,
  );
});
