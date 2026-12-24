// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vitest";
import { toKey } from "./keys";
import { action, FocusList, ScreenStack, type Screen } from "./stack";

function key(init: KeyboardEventInit & { keyCode?: number }) {
  const event = new KeyboardEvent("keydown", init);
  if (init.keyCode !== undefined)
    Object.defineProperty(event, "keyCode", { value: init.keyCode });
  return event;
}

test("remote and desktop keys map to the same remote keys", () => {
  expect(toKey(key({ key: "ArrowLeft" }))).toBe("left");
  expect(toKey(key({ key: "Unidentified", keyCode: 40 }))).toBe("down");
  expect(toKey(key({ key: "Enter" }))).toBe("ok");
  expect(toKey(key({ key: "Unidentified", keyCode: 461 }))).toBe("back");
  expect(toKey(key({ key: "Escape" }))).toBe("back");
  expect(toKey(key({ key: "Unidentified", keyCode: 403 }))).toBe("red");
  expect(toKey(key({ key: "Unidentified", keyCode: 406 }))).toBe("blue");
  expect(toKey(key({ key: "a" }))).toBeNull();
});

function screen(name: string, overlay = false) {
  const element = document.createElement("section");
  const button = action(name, () => {});
  element.append(button);
  const shown = vi.fn(() => button.focus());
  const disposed = vi.fn();
  const layer: Screen = {
    element,
    overlay,
    show: shown,
    handleKey: () => false,
    dispose: disposed,
  };
  return { layer, button, shown, disposed };
}

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.replaceChildren(root);
});

test("one Back closes exactly one layer and restores the revealed focus", () => {
  const stack = new ScreenStack(root);
  const home = screen("home");
  const grid = screen("grid");
  const detail = screen("detail");
  stack.push(home.layer);
  stack.push(grid.layer);
  grid.button.blur();
  stack.push(detail.layer);

  expect(stack.handleKey("back")).toBe(true);
  expect(detail.disposed).toHaveBeenCalledOnce();
  expect(stack.contains(detail.layer)).toBe(false);
  expect(document.activeElement).toBe(grid.button);
  expect(grid.layer.element.hidden).toBe(false);
  expect(grid.layer.element.hasAttribute("inert")).toBe(false);

  expect(stack.handleKey("back")).toBe(true);
  expect(stack.top).toBe(home.layer);
  // Back on the root is left to the platform.
  expect(stack.handleKey("back")).toBe(false);
  expect(stack.depth).toBe(1);
});

test("the top layer consumes Back before the stack closes it", () => {
  const stack = new ScreenStack(root);
  stack.push(screen("home").layer);
  const keyboard = screen("form");
  let open = true;
  keyboard.layer.handleKey = (pressed) => {
    if (pressed === "back" && open) {
      open = false;
      return true;
    }
    return false;
  };
  stack.push(keyboard.layer);
  expect(stack.handleKey("back")).toBe(true);
  expect(stack.top).toBe(keyboard.layer);
  expect(stack.handleKey("back")).toBe(true);
  expect(stack.depth).toBe(1);
});

test("only an overlay keeps the screen below visible, and it stays inert", () => {
  const stack = new ScreenStack(root);
  const base = screen("base");
  const full = screen("full");
  stack.push(base.layer);
  stack.push(full.layer);
  expect(base.layer.element.hidden).toBe(true);
  stack.pop();
  const warning = screen("warning", true);
  stack.push(warning.layer);
  expect(base.layer.element.hidden).toBe(false);
  expect(base.layer.element.hasAttribute("inert")).toBe(true);
});

test("a pushed layer plays its entrance, and only a closed screen replays the one below", () => {
  const stack = new ScreenStack(root);
  const base = screen("base");
  const full = screen("full");
  const warning = screen("warning", true);
  stack.push(base.layer);
  stack.push(full.layer);
  expect(full.layer.element.classList.contains("is-entering")).toBe(true);
  full.layer.element.dispatchEvent(new Event("animationend"));
  expect(full.layer.element.classList.contains("is-entering")).toBe(false);

  stack.push(warning.layer);
  expect(warning.layer.element.classList.contains("overlay-layer")).toBe(true);
  stack.pop();
  // Closing an overlay leaves the screen below in place.
  expect(full.layer.element.classList.contains("is-returning")).toBe(false);
  stack.pop();
  expect(base.layer.element.classList.contains("is-returning")).toBe(true);
});

test("OK activates the focused control of the top layer", () => {
  const stack = new ScreenStack(root);
  const activated = vi.fn();
  const element = document.createElement("section");
  const button = action("Lire", activated);
  element.append(button);
  stack.push({ element, show: () => button.focus(), handleKey: () => false });
  expect(stack.handleKey("ok")).toBe(true);
  expect(activated).toHaveBeenCalledOnce();
});

test("dismiss and reset close the layers above and dispose them", () => {
  const stack = new ScreenStack(root);
  const home = screen("home");
  const detail = screen("detail");
  const playback = screen("playback");
  stack.push(home.layer);
  stack.push(detail.layer);
  stack.push(playback.layer);
  expect(stack.dismiss(detail.layer)).toBe(true);
  expect(stack.top).toBe(home.layer);
  expect(playback.disposed).toHaveBeenCalledOnce();
  expect(stack.dismiss(detail.layer)).toBe(false);

  const fresh = screen("fresh");
  stack.reset(fresh.layer);
  expect(home.disposed).toHaveBeenCalledOnce();
  expect(stack.depth).toBe(1);
  expect(root.children).toHaveLength(1);
});

test("a focus list moves without wrapping", () => {
  const items = [action("A", () => {}), action("B", () => {})];
  document.body.append(...items);
  const list = new FocusList(items);
  list.focus();
  expect(list.move(-1)).toBe(false);
  expect(list.move(1)).toBe(true);
  expect(document.activeElement).toBe(items[1]);
  expect(list.move(1)).toBe(false);
});

test("a focus list in a scroller scrolls one step at a time, keeping a neighbour in view", () => {
  // Room for five 60 px items on a 70 px pitch, twenty items in all.
  const scroller = document.createElement("div");
  let scrollTop = 0;
  Object.defineProperties(scroller, {
    clientHeight: { value: 340 },
    scrollHeight: { value: 20 * 70 - 10 },
    scrollTop: { get: () => scrollTop, set: (v: number) => (scrollTop = v) },
  });
  const items = Array.from({ length: 20 }, (_, i) => {
    const item = action(`${i}`, () => {});
    Object.defineProperties(item, {
      offsetTop: { value: i * 70 },
      offsetHeight: { value: 60 },
    });
    return item;
  });
  scroller.append(...items);
  document.body.append(scroller);
  const list = new FocusList(items);
  list.scroller = scroller;

  list.focus();
  list.move(1);
  list.move(1);
  list.move(1);
  expect(document.activeElement).toBe(items[3]);
  expect(scrollTop).toBe(0);
  // Past the last item but one in view, it scrolls by about one item, not a page.
  list.move(1);
  expect(scrollTop).toBe(4 * 70 + 60 + 60 - 340);
  list.move(1);
  expect(scrollTop).toBe(5 * 70 + 60 + 60 - 340);
  // Back up, it holds until the focus nears the top edge.
  list.move(-1);
  list.move(-1);
  expect(scrollTop).toBe(5 * 70 + 60 + 60 - 340);
  list.move(-1);
  expect(scrollTop).toBe(2 * 70 - 60);
  // The last item rests on the bottom edge.
  list.index = 19;
  list.focus();
  expect(scrollTop).toBe(20 * 70 - 10 - 340);
});
