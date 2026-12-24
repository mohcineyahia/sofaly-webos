import type { Kind } from "../store/library";
import { Ambient, safeArtwork } from "./ambient";
import { splitName } from "./names";
import { action } from "./stack";
import { titleName, type Title } from "./tile";

/** One title of the day's selection, with what the lists already say about it. */
export interface HeroPick {
  kind: Kind;
  title: Title;
  /** The first named category of the title, provider tags removed. */
  category: string | null;
}

/** What the title's details add once they arrive. */
export interface HeroInfo {
  backdrop: string | null;
  plot: string | null;
  /** Year, duration or seasons, shown after the kind and category. */
  facts: string[];
}

export interface HeroPool {
  kind: Kind;
  titles: readonly Title[];
  category(title: Title): string | null;
}

const SLIDES = 5;
const ADVANCE_MS = 9_000;
const KIND_LABEL: Record<Kind, string> = { movies: "Film", series: "Série" };

/** mulberry32: a tiny seeded generator, so a day's selection is the same on every visit. */
function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The local calendar day of `now`, as a seed (20261222 for 22 December 2026). */
export function daySeed(now: number): number {
  const date = new Date(now);
  return (
    date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate()
  );
}

function draw(pool: HeroPool, count: number, next: () => number): HeroPick[] {
  // Titles with artwork make a better hero; the others are used only when none has one.
  const illustrated = pool.titles.filter((title) => safeArtwork(title.poster));
  const source = illustrated.length > 0 ? illustrated : pool.titles;
  const chosen = new Set<number>();
  const wanted = Math.min(count, source.length);
  for (let tries = 0; chosen.size < wanted && tries < wanted * 20; tries++)
    chosen.add(Math.floor(next() * source.length));
  return [...chosen].map((index) => ({
    kind: pool.kind,
    title: source[index],
    category: pool.category(source[index]),
  }));
}

/**
 * The day's editorial selection: up to five titles, movies and series alternating, drawn
 * with a seed of the local date so Home keeps the same picks all day.
 */
export function heroPicks(pools: HeroPool[], seed: number): HeroPick[] {
  const next = generator(seed);
  const drawn = pools.map((pool) => draw(pool, SLIDES, next));
  const picks: HeroPick[] = [];
  // One from each pool in turn; a short pool leaves its share to the others.
  for (let i = 0; picks.length < SLIDES && drawn.some((l) => i < l.length); i++)
    for (const list of drawn)
      if (list[i] && picks.length < SLIDES) picks.push(list[i]);
  return picks;
}

export interface HeroOptions {
  open(pick: HeroPick): void;
  /** Details of a pick; a failure (null) keeps the poster treatment. */
  details(pick: HeroPick, signal: AbortSignal): Promise<HeroInfo | null>;
  /** Whether the carousel may advance by itself now (the screen is on top). */
  canAdvance(): boolean;
}

function sameTitle(a: HeroPick, b: HeroPick): boolean {
  return a.kind === b.kind && a.title.id === b.title.id;
}

/** Same title with the same name, poster and category, so nothing to redraw. */
function samePick(a: HeroPick, b: HeroPick): boolean {
  return (
    sameTitle(a, b) &&
    a.title.name === b.title.name &&
    a.title.poster === b.title.poster &&
    a.category === b.category
  );
}

function reducedMotion(): boolean {
  return (
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  );
}

/**
 * Home's editorial carousel. The artwork lives on a fixed stage behind the screen and the
 * lockup (title, facts, synopsis, one action) scrolls with the rows. Left and Right browse
 * the picks; while the action has focus the carousel advances on its own every nine
 * seconds, unless the viewer asked for reduced motion. Artwork is the provider backdrop
 * when the details give one, otherwise the poster over a wash of its own colors.
 */
export class Hero {
  readonly element = document.createElement("div");
  readonly stage = document.createElement("div");
  readonly button: HTMLButtonElement;
  private readonly wash = new Ambient("hero-wash");
  private readonly backdrops: HTMLImageElement[];
  private readonly poster = document.createElement("img");
  private readonly heading = document.createElement("h2");
  private readonly meta = document.createElement("p");
  private readonly plot = document.createElement("p");
  private readonly dots = document.createElement("div");
  private readonly lockup = document.createElement("div");
  private readonly infos = new Map<string, Promise<HeroInfo | null>>();
  private readonly controller = new AbortController();
  private picks: HeroPick[] = [];
  private index = 0;
  private front = 0;
  /** Set once the current pick's backdrop is up, so a late poster stays hidden. */
  private backdropShown = false;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly options: HeroOptions) {
    this.element.className = "hero";
    this.stage.className = "hero-stage";
    this.stage.setAttribute("aria-hidden", "true");
    this.backdrops = [0, 1].map(() => {
      const image = document.createElement("img");
      image.className = "hero-backdrop";
      image.alt = "";
      image.decoding = "async";
      image.referrerPolicy = "no-referrer";
      return image;
    });
    this.poster.className = "hero-poster";
    this.poster.alt = "";
    this.poster.decoding = "async";
    this.poster.referrerPolicy = "no-referrer";
    const art = document.createElement("div");
    art.className = "hero-art";
    art.append(...this.backdrops);
    this.stage.append(this.wash.element, art, this.poster);

    this.lockup.className = "hero-lockup";
    this.heading.className = "hero-title";
    this.meta.className = "hero-meta";
    this.plot.className = "hero-plot";
    this.button = action("Voir la fiche", () => {
      const pick = this.picks[this.index];
      if (pick) this.options.open(pick);
    });
    this.button.classList.add("hero-action");
    this.button.addEventListener("focus", () => this.play());
    this.button.addEventListener("blur", () => this.pause());
    this.dots.className = "hero-dots";
    const actions = document.createElement("div");
    actions.className = "hero-actions";
    actions.append(this.button, this.dots);
    this.lockup.append(this.heading, this.meta, this.plot, actions);
    this.element.append(this.lockup);
  }

  get current(): HeroPick | undefined {
    return this.picks[this.index];
  }

  /** Shows a new selection, keeping the same title in front when it is still picked. */
  setPicks(picks: HeroPick[]) {
    const previous = this.picks;
    const current = this.current;
    this.picks = picks;
    if (
      picks.length === previous.length &&
      picks.every((pick, i) => sameTitle(pick, previous[i]))
    ) {
      // A refresh can bring the same titles with a new name, category or poster.
      if (picks.some((pick, i) => !samePick(pick, previous[i])))
        this.show(this.index, false);
      return;
    }
    const kept = current
      ? picks.findIndex((pick) => sameTitle(pick, current))
      : -1;
    this.dots.replaceChildren(
      ...picks.map(() => document.createElement("span")),
    );
    this.dots.hidden = picks.length < 2;
    this.show(Math.max(0, kept), kept < 0);
  }

  focus() {
    this.button.focus({ preventScroll: true });
  }

  /** Browses the picks without wrapping; false at either end. */
  move(step: -1 | 1): boolean {
    const next = this.index + step;
    if (next < 0 || next >= this.picks.length) return false;
    this.show(next, true);
    // A manual change restarts the wait before the next automatic one.
    if (this.timer !== undefined) this.play();
    return true;
  }

  dispose() {
    this.pause();
    this.wash.dispose();
    this.controller.abort();
  }

  private play() {
    this.pause();
    if (this.picks.length < 2) return;
    // The preference is read on each tick, so turning it on stops the carousel at once.
    this.timer = setInterval(() => {
      if (this.options.canAdvance() && !reducedMotion())
        this.show((this.index + 1) % this.picks.length, true);
    }, ADVANCE_MS);
  }

  private pause() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private show(index: number, changed: boolean) {
    const pick = this.picks[index];
    this.index = index;
    [...this.dots.children].forEach((dot, i) =>
      dot.classList.toggle("is-current", i === index),
    );
    if (!pick) return;
    const { tags, title } = splitName(titleName(pick.title));
    this.heading.textContent = title;
    this.renderMeta(pick, tags, []);
    this.plot.textContent = "";
    this.plot.classList.add("is-empty");
    if (changed) {
      // The lockup rises into place; only opacity and transform animate.
      this.lockup.classList.remove("is-changing");
      void this.lockup.offsetWidth;
      this.lockup.classList.add("is-changing");
    }
    this.wash.show(pick.title.poster);
    this.hideArt();
    // The list poster stands in while the details load; a loaded backdrop replaces it.
    this.showPoster(pick);
    void this.info(pick).then((info) => {
      if (!this.showing(pick)) return;
      if (info) {
        this.renderMeta(pick, tags, info.facts);
        this.plot.textContent = info.plot ?? "";
        this.plot.classList.toggle("is-empty", !info.plot);
      }
      this.showArt(pick, info?.backdrop ?? null);
    });
    const following = this.picks[(index + 1) % this.picks.length];
    if (following && following !== pick) void this.info(following);
  }

  private renderMeta(pick: HeroPick, tags: string, facts: string[]) {
    const parts = [KIND_LABEL[pick.kind], pick.category, ...facts].filter(
      (part): part is string => Boolean(part),
    );
    const nodes: Node[] = [];
    if (tags) {
      const badge = document.createElement("span");
      badge.className = "name-tag";
      badge.textContent = tags;
      nodes.push(badge, document.createTextNode(" "));
    }
    nodes.push(document.createTextNode(parts.join(" · ")));
    this.meta.replaceChildren(...nodes);
  }

  private info(pick: HeroPick): Promise<HeroInfo | null> {
    const key = `${pick.kind}:${pick.title.id}`;
    let info = this.infos.get(key);
    if (!info) {
      info = this.options
        .details(pick, this.controller.signal)
        .catch(() => null);
      this.infos.set(key, info);
    }
    return info;
  }

  private hideArt() {
    this.backdrops.forEach((image) => image.classList.remove("is-shown"));
    this.poster.classList.remove("is-shown");
    this.backdropShown = false;
  }

  /** Whether `pick` is still the title in front (picks are replaced on refresh). */
  private showing(pick: HeroPick): boolean {
    return this.current !== undefined && sameTitle(this.current, pick);
  }

  private showArt(pick: HeroPick, backdrop: string | null) {
    const address = safeArtwork(backdrop);
    // Without a backdrop, or when it fails to load, the poster already shown stays.
    if (!address) return;
    const image = this.backdrops[1 - this.front];
    image.onload = () => {
      if (!this.showing(pick)) return;
      image.classList.add("is-shown");
      this.backdrops[this.front].classList.remove("is-shown");
      this.front = 1 - this.front;
      this.backdropShown = true;
      this.poster.classList.remove("is-shown");
    };
    image.onerror = null;
    image.src = address;
  }

  private showPoster(pick: HeroPick) {
    const poster = safeArtwork(pick.title.poster);
    if (!poster) return;
    this.poster.onload = () => {
      if (this.showing(pick) && !this.backdropShown)
        this.poster.classList.add("is-shown");
    };
    this.poster.src = poster;
  }
}
