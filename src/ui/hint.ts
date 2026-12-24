import { messages } from "./i18n";

const text = messages(
  { keys: "Flèches : se déplacer · OK : ouvrir · Retour : revenir" },
  { keys: "Arrows: move · OK: open · Back: go back" },
);

/** How long ineffective presses must last before the hint appears. */
export const BLOCKAGE_DELAY = 10_000;
/** A pause longer than this ends a streak: the viewer stopped trying, they are not stuck. */
export const STREAK_GAP = 4_000;

/**
 * Passive reminder of the keys, shown when the viewer keeps pressing keys for
 * `BLOCKAGE_DELAY` and none of them changes focus or screen. It never takes focus and is
 * not a layer, so Back keeps its usual meaning. Any effective key hides it.
 */
export class BlockageHint {
  readonly element: HTMLElement;
  private streakStart: number | null = null;
  private lastPress = 0;

  constructor(private readonly now: () => number = () => Date.now()) {
    this.element = document.createElement("div");
    this.element.className = "blockage-hint";
    this.element.setAttribute("role", "status");
    this.element.textContent = text().keys;
    this.element.hidden = true;
  }

  get visible(): boolean {
    return !this.element.hidden;
  }

  /** Records one physical key press and whether it changed focus or screen. */
  record(effective: boolean) {
    const time = this.now();
    if (effective) {
      this.reset();
      return;
    }
    if (this.streakStart === null || time - this.lastPress > STREAK_GAP) {
      this.streakStart = time;
    }
    this.lastPress = time;
    if (time - this.streakStart >= BLOCKAGE_DELAY) {
      // The language can change after the shell starts; show the current one.
      this.element.textContent = text().keys;
      this.element.hidden = false;
    }
  }

  /** Hides the hint and forgets the current streak. */
  reset() {
    this.streakStart = null;
    this.element.hidden = true;
  }
}
