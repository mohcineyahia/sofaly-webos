import type { Key } from "./keys";

/**
 * Plays a layer's enter or return animation (transform and opacity only, see tokens.css).
 * The class is removed when the animation ends so a later visit can play it again.
 */
function animate(element: HTMLElement, name: "is-entering" | "is-returning") {
  element.classList.remove("is-entering", "is-returning");
  element.classList.add(name);
  const done = (event: Event) => {
    if (event.target !== element) return;
    element.classList.remove(name);
    element.removeEventListener("animationend", done);
  };
  element.addEventListener("animationend", done);
}

/**
 * One layer of the interface: a full screen, or an overlay such as a warning that keeps
 * the screen below visible. A screen owns its focus and its pending work.
 */
export interface Screen {
  readonly element: HTMLElement;
  readonly overlay?: boolean;
  /** Called each time the screen becomes the top layer; it must focus one of its controls. */
  show(): void;
  /**
   * Handles a key while the screen is on top. Return true only when the key had an effect
   * (focus moved, an action ran, a layer closed). An unhandled Back closes the screen, and an
   * unhandled OK activates the focused control. `repeat` is true when the key is held down.
   */
  handleKey(key: Key, repeat?: boolean): boolean;
  /** Called once when the screen leaves the stack; cancel pending requests here. */
  dispose?(): void;
}

/**
 * Ordered layers with one rule for Back: a press is consumed by the top layer only, and
 * closing a layer restores the focus of the one it revealed. Back on the root is left to
 * the platform.
 */
export class ScreenStack {
  private readonly screens: Screen[] = [];

  constructor(private readonly root: HTMLElement) {}

  get top(): Screen | undefined {
    return this.screens.at(-1);
  }

  get depth(): number {
    return this.screens.length;
  }

  /** False once a screen has been closed, so a late completion can tell it was dismissed. */
  contains(screen: Screen): boolean {
    return this.screens.includes(screen);
  }

  isTop(screen: Screen): boolean {
    return this.top === screen;
  }

  push(screen: Screen) {
    this.screens.push(screen);
    if (screen.overlay) screen.element.classList.add("overlay-layer");
    this.root.append(screen.element);
    this.refresh();
    animate(screen.element, "is-entering");
    screen.show();
  }

  /** Closes the top layer, never the root. Returns whether a layer was closed. */
  pop(): boolean {
    if (this.screens.length <= 1) return false;
    const covered = !this.top?.overlay;
    this.close(this.screens.length - 1);
    this.refresh();
    if (covered && this.top) animate(this.top.element, "is-returning");
    this.top?.show();
    return true;
  }

  /** Closes `screen` and every layer above it, if it is still open and not the root. */
  dismiss(screen: Screen): boolean {
    const index = this.screens.indexOf(screen);
    if (index < 1) return false;
    const covered = this.screens.slice(index).some((layer) => !layer.overlay);
    while (this.screens.length > index) this.close(this.screens.length - 1);
    this.refresh();
    if (covered && this.top) animate(this.top.element, "is-returning");
    this.top?.show();
    return true;
  }

  /** Disposes a covered screen without moving focus on the visible screen. */
  discardCovered(screen: Screen): boolean {
    const index = this.screens.indexOf(screen);
    if (index < 1 || index === this.screens.length - 1) return false;
    this.close(index);
    this.refresh();
    return true;
  }

  /** Replaces every layer with a new root, for example after signing in or out. */
  reset(screen: Screen) {
    while (this.screens.length > 0) this.close(this.screens.length - 1);
    this.push(screen);
  }

  /** Routes one key press; returns whether it had an effect. */
  handleKey(key: Key, repeat = false): boolean {
    const top = this.top;
    if (!top) return false;
    if (top.handleKey(key, repeat)) return true;
    if (key === "back") return this.pop();
    if (key === "ok") {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && top.element.contains(focused)) {
        focused.click();
        return true;
      }
    }
    return false;
  }

  private close(index: number) {
    const [screen] = this.screens.splice(index, 1);
    screen.element.remove();
    screen.dispose?.();
  }

  private refresh() {
    let visible = true;
    for (let i = this.screens.length - 1; i >= 0; i--) {
      const { element, overlay } = this.screens[i];
      element.hidden = !visible;
      element.toggleAttribute("inert", i !== this.screens.length - 1);
      visible &&= overlay === true;
    }
  }
}

/**
 * Focus within a single row or column of controls, without wrapping. Screens map their
 * own direction keys to `move(-1)` and `move(1)`.
 */
export class FocusList {
  /**
   * The scrolling container the items live in, if any. Focus then moves without the
   * browser's own scrolling, which centres an item out of view and jumps a whole page:
   * the container scrolls just enough to show the item and a neighbour past it.
   */
  scroller?: HTMLElement;

  constructor(
    public items: HTMLElement[],
    public index = 0,
  ) {}

  get current(): HTMLElement | undefined {
    return this.items[this.index];
  }

  focus() {
    this.index = Math.max(0, Math.min(this.index, this.items.length - 1));
    const item = this.current;
    if (!item) return;
    if (!this.scroller) {
      item.focus();
      return;
    }
    reveal(this.scroller, item);
    item.focus({ preventScroll: true });
  }

  move(delta: number): boolean {
    const next = this.index + delta;
    if (next < 0 || next >= this.items.length) return false;
    this.index = next;
    this.focus();
    return true;
  }
}

/**
 * Scrolls `container` vertically by the least amount that shows `item` with room for about
 * one more item past it, or the container's edge. `container` must be the item's offset
 * parent (positioned).
 */
export function reveal(container: HTMLElement, item: HTMLElement) {
  const room = container.clientHeight;
  const height = item.offsetHeight;
  if (room <= 0 || height <= 0) return;
  const margin = Math.max(0, Math.min(height, (room - height) / 2));
  const top = item.offsetTop - margin;
  const bottom = item.offsetTop + height + margin;
  let next = container.scrollTop;
  if (top < next) next = top;
  else if (bottom > next + room) next = bottom - room;
  next = Math.max(0, Math.min(next, container.scrollHeight - room));
  if (next !== container.scrollTop) container.scrollTop = next;
}

/** Keeps `list().index` on whichever of its items receives focus, by arrows, Tab or click. */
export function followFocus(container: HTMLElement, list: () => FocusList) {
  container.addEventListener("focusin", (event) => {
    const index = list().items.indexOf(event.target as HTMLElement);
    if (index >= 0) list().index = index;
  });
}

/** A remote-activated button; OK reaches it through `click`. */
export function action(
  label: string,
  onActivate: () => void,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "action focusable";
  button.textContent = label;
  button.addEventListener("click", onActivate);
  return button;
}

/** A label that truncates inside its control, leaving the control's focus ring unclipped. */
export function clippedLabel(...content: (Node | string)[]): HTMLSpanElement {
  const label = document.createElement("span");
  label.className = "label-clip";
  label.append(...content);
  return label;
}
