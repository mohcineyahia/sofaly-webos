import { messages } from "./i18n";
import { nameContent } from "./names";
import { clippedLabel, FocusList } from "./stack";

/** Where a rail lives, and where its entries lead. */
export type Place = "home" | "movies" | "series";
export type Destination =
  | Place
  | "search"
  | "history"
  | "favorites"
  | "account"
  | "languages"
  | "diagnostic";

const SVG = "http://www.w3.org/2000/svg";

/** Authored line icons on a 24 px grid, drawn with one round-capped stroke. */
const ICONS: Record<Destination, string[]> = {
  search: [
    "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z",
    "M15.5 15.5 20 20",
  ],
  home: [
    "M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z",
  ],
  movies: [
    "M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z",
    "M8 5v14M16 5v14M4 9.5h4M4 14.5h4M16 9.5h4M16 14.5h4",
  ],
  series: [
    "M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z",
    "M8.5 21h7M12 17v4",
  ],
  history: [
    "M4.5 12a7.5 7.5 0 1 0 2.2-5.3",
    "M4.5 4.5v3.5H8",
    "M12 8v4.25l2.75 1.75",
  ],
  favorites: [
    "M12 3.5l2.6 5.3 5.9.86-4.27 4.15 1 5.86L12 16.9l-5.25 2.77 1-5.86L3.5 9.66l5.9-.86z",
  ],
  account: [
    "M12 12a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5z",
    "M5 20a7 7 0 0 1 14 0",
  ],
  languages: [
    "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z",
    "M4 12h16M12 4c2.2 2.3 3.3 5 3.3 8s-1.1 5.7-3.3 8c-2.2-2.3-3.3-5-3.3-8s1.1-5.7 3.3-8z",
  ],
  diagnostic: ["M3.5 12h4l2.5-6 4 12 2.5-6h4"],
};

const text = messages(
  {
    labels: {
      search: "Recherche",
      home: "Accueil",
      movies: "Films",
      series: "Séries",
      history: "Historique",
      favorites: "Favoris",
      account: "Compte",
      languages: "Langues",
      diagnostic: "Diagnostic",
    } as Record<Destination, string>,
    menu: "Menu",
    categories: "Catégories",
  },
  {
    labels: {
      search: "Search",
      home: "Home",
      movies: "Films",
      series: "Series",
      history: "History",
      favorites: "Favorites",
      account: "Account",
      languages: "Languages",
      diagnostic: "Diagnostics",
    },
    menu: "Menu",
    categories: "Categories",
  },
);

function icon(destination: Destination): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("rail-icon");
  for (const d of ICONS[destination]) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

export interface RailOptions {
  place: Place;
  /** Entries in order; the main ones first, then Account and Languages at the bottom. */
  entries: Destination[];
  go: (destination: Destination) => void;
  /** Accessible name of an entry when its label alone is ambiguous. */
  describe?: Partial<Record<Destination, string>>;
}

/**
 * The left menu (Galerie): a slim column of icons that opens into labels, and in a
 * section into its categories, while one of its entries has focus. The open state is
 * derived from focus (`:focus-within`), so it can never disagree with where focus is.
 */
export class Rail {
  readonly element: HTMLElement;
  private readonly main: HTMLButtonElement[] = [];
  private readonly bottom: HTMLButtonElement[] = [];
  private readonly categoryList: HTMLElement;
  private readonly categoryTrack: HTMLElement;
  private readonly categoryGroup: HTMLElement;
  private categories: HTMLButtonElement[] = [];
  private readonly list = new FocusList([]);
  private applied = 0;
  /** The first category in view. */
  private top = 0;

  constructor(options: RailOptions) {
    this.element = document.createElement("nav");
    this.element.className = "rail";
    this.element.setAttribute("aria-label", text().menu);
    const scrim = document.createElement("div");
    scrim.className = "rail-scrim";
    const mainGroup = document.createElement("div");
    mainGroup.className = "rail-group";
    const bottomGroup = document.createElement("div");
    bottomGroup.className = "rail-group rail-bottom";
    this.categoryGroup = document.createElement("div");
    this.categoryGroup.className = "rail-categories";
    this.categoryGroup.hidden = true;
    const heading = document.createElement("p");
    heading.className = "rail-heading";
    heading.textContent = text().categories;
    this.categoryList = document.createElement("div");
    this.categoryList.className = "rail-category-list";
    this.categoryTrack = document.createElement("div");
    this.categoryTrack.className = "rail-category-track";
    this.categoryList.append(this.categoryTrack);
    this.categoryGroup.append(heading, this.categoryList);

    for (const destination of options.entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "rail-item focusable";
      button.dataset.destination = destination;
      const disc = document.createElement("span");
      disc.className = "rail-disc";
      disc.append(icon(destination));
      const label = document.createElement("span");
      label.className = "rail-label";
      label.textContent = text().labels[destination];
      button.append(disc, label);
      const description = options.describe?.[destination];
      if (description) button.setAttribute("aria-label", description);
      if (destination === options.place)
        button.setAttribute("aria-current", "page");
      button.addEventListener("click", () => options.go(destination));
      if (
        destination === "account" ||
        destination === "languages" ||
        destination === "diagnostic"
      ) {
        this.bottom.push(button);
        bottomGroup.append(button);
      } else {
        this.main.push(button);
        mainGroup.append(button);
      }
    }
    this.element.append(scrim, mainGroup, this.categoryGroup, bottomGroup);
    this.relist();

    // Focus moved by other means (pointer, Tab) keeps the remembered entry in step, and
    // slides a category that was faded out past the list's height back into view.
    this.element.addEventListener("focusin", (event) => {
      const index = this.list.items.indexOf(event.target as HTMLElement);
      if (index < 0) return;
      this.list.index = index;
      this.reveal();
    });
  }

  /** Whether one of the rail's entries has focus. */
  get active(): boolean {
    return this.element.contains(document.activeElement);
  }

  /** Lists a section's categories (All first); OK on one calls `apply` with its index. */
  setCategories(labels: string[], apply: (index: number) => void) {
    this.categories = labels.map((text, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "rail-category focusable";
      button.append(clippedLabel(...nameContent(text)));
      button.addEventListener("click", () => apply(index));
      return button;
    });
    this.categoryTrack.replaceChildren(...this.categories);
    this.top = 0;
    this.categoryGroup.hidden = this.categories.length === 0;
    this.relist();
    this.setApplied(Math.min(this.applied, this.categories.length - 1));
    this.reveal();
  }

  setApplied(index: number) {
    this.applied = Math.max(0, index);
    this.categories.forEach((button, i) =>
      button.setAttribute("aria-pressed", String(i === this.applied)),
    );
  }

  /** The category the remembered focus is on, if any. */
  get exploredCategory(): number {
    return this.categories.indexOf(this.list.current as HTMLButtonElement);
  }

  /** The entry the remembered focus is on, when it is not a category. */
  get exploredDestination(): Destination | undefined {
    return this.list.current?.dataset.destination as Destination | undefined;
  }

  /** Whether the remembered entry is the given destination. */
  isOn(destination: Destination): boolean {
    return this.exploredDestination === destination;
  }

  /** Focuses the current place's entry. */
  focusCurrent() {
    this.focusItem(this.entry(this.placeEntry()));
  }

  /** Focuses the applied category, or the current place without categories. */
  focusApplied() {
    const category = this.categories[this.applied];
    if (category) this.focusItem(category);
    else this.focusCurrent();
  }

  /** Focuses a category by index, or an entry by destination. */
  focusAt(target: number | Destination) {
    const item =
      typeof target === "number" ? this.categories[target] : this.entry(target);
    if (item) this.focusItem(item);
    else this.focusApplied();
  }

  /** Restores focus to the remembered entry. */
  focus() {
    const current = this.list.current;
    if (current) this.focusItem(current);
    else this.focusApplied();
  }

  /** Up and Down move through the entries; the edges stop without wrapping. */
  move(step: -1 | 1): boolean {
    const next = this.list.index + step;
    if (next < 0 || next >= this.list.items.length) return false;
    this.focusItem(this.list.items[next]);
    return true;
  }

  private placeEntry(): HTMLButtonElement | undefined {
    return this.main.find((button) => button.hasAttribute("aria-current"));
  }

  private entry(destination: Destination | HTMLButtonElement | undefined) {
    if (!destination || typeof destination !== "string") return destination;
    return [...this.main, ...this.bottom].find(
      (button) => button.dataset.destination === destination,
    );
  }

  private focusItem(item: HTMLElement | undefined) {
    if (!item) return;
    const index = this.list.items.indexOf(item);
    if (index < 0) return;
    this.list.index = index;
    this.reveal();
    // The list slides by itself; native focus scrolling would jump a whole page.
    item.focus({ preventScroll: true });
  }

  /**
   * Slides the categories so the focused one shows, one entry at a time, keeping a
   * neighbour in view past it while there is one. Entries outside the list's height fade
   * out instead of being cut, so the focus ring and halo always stay whole.
   */
  private reveal() {
    const first = this.categories[0];
    const second = this.categories[1];
    const room = this.categoryList.clientHeight;
    // Not laid out yet (hidden, or a test DOM): everything stays in place.
    if (!first || room <= 0) return;
    const pitch = second ? second.offsetTop - first.offsetTop : room;
    if (pitch <= 0) return;
    const shown = Math.max(
      1,
      Math.floor((room + pitch - first.offsetHeight) / pitch),
    );
    const focused = this.categories.indexOf(
      this.list.current as HTMLButtonElement,
    );
    if (focused >= 0) {
      const margin = shown >= 3 ? 1 : 0;
      if (focused < this.top + margin) this.top = focused - margin;
      else if (focused > this.top + shown - 1 - margin)
        this.top = focused - shown + 1 + margin;
    }
    this.top = Math.max(0, Math.min(this.top, this.categories.length - shown));
    this.categoryTrack.style.transform = `translateY(${-this.top * pitch}px)`;
    this.categories.forEach((button, i) =>
      button.classList.toggle("is-out", i < this.top || i >= this.top + shown),
    );
  }

  private relist() {
    const current = this.list.current;
    this.list.items = [...this.main, ...this.categories, ...this.bottom];
    const index = current ? this.list.items.indexOf(current) : -1;
    this.list.index = index >= 0 ? index : 0;
  }
}
