import { counted, messages } from "./i18n";
import { posterTile, type MissingArt, type Title } from "./tile";

const text = messages(
  { more: "Tout voir", title: "titre", titles: "titres" },
  { more: "See all", title: "title", titles: "titles" },
);

/** Poster width plus the gap to the next one, in px (tokens: --poster-width, --space-4). */
export const TILE_STEP = 232 + 40;
/** Tiles kept in the page around the focused one; the others are dropped. */
const BEFORE = 1;
const AFTER = 8;

export interface RowOptions {
  key: string;
  heading: Node[];
  /** Muted words after the heading, such as the section ("Films"). */
  caption?: string;
  titles: readonly Title[];
  /** The identity kept across rebuilds; defaults to the ID (one kind per row). */
  identify?(title: Title): string;
  note?(title: Title): string | undefined;
  progress?(title: Title): number | undefined;
  open(title: Title): void;
  /** A last tile leading to the whole category, with its title count. */
  more?: { total: number; open(): void };
  missing: MissingArt;
}

/**
 * One horizontal row of posters. The focused poster stays at the content edge and the
 * track slides under it (transform only); only the tiles near the focus exist in the page,
 * so a long row costs about ten tiles.
 */
export class PosterRow {
  readonly element = document.createElement("section");
  readonly key: string;
  index = 0;
  private readonly track = document.createElement("div");
  private readonly tiles = new Map<number, HTMLButtonElement>();
  private live = false;

  constructor(private readonly options: RowOptions) {
    this.key = options.key;
    this.element.className = "home-row";
    const heading = document.createElement("h2");
    heading.className = "row-heading";
    heading.append(...options.heading);
    if (options.caption) {
      const caption = document.createElement("span");
      caption.className = "row-caption";
      caption.textContent = options.caption;
      heading.append(caption);
    }
    this.track.className = "row-track";
    this.element.append(heading, this.track);
  }

  get size(): number {
    return this.options.titles.length + (this.options.more ? 1 : 0);
  }

  /** The title under the focus, or undefined on the "Tout voir" tile. */
  get title(): Title | undefined {
    return this.options.titles[this.index];
  }

  private get onMore(): boolean {
    return !!this.options.more && this.index === this.options.titles.length;
  }

  /** Takes over a previous row's place: the same title when it remains, else the same slot. */
  restore(previous: PosterRow) {
    // "Tout voir" stays on "Tout voir", wherever the row now ends.
    if (previous.onMore && this.options.more) {
      this.index = this.size - 1;
      return;
    }
    const kept = previous.title && previous.identity(previous.title);
    const same =
      kept === undefined
        ? -1
        : this.options.titles.findIndex(
            (title) => this.identity(title) === kept,
          );
    this.index = same >= 0 ? same : Math.min(previous.index, this.size - 1);
  }

  private identity(title: Title): string {
    return this.options.identify?.(title) ?? title.id;
  }

  /** Mounts the tiles near the focus, or drops them while the row is far from view. */
  mount(on: boolean) {
    this.live = on;
    this.render();
  }

  focus() {
    this.index = Math.max(0, Math.min(this.index, this.size - 1));
    this.live = true;
    this.render();
    // The track slides the tile into place; the page itself must never scroll.
    this.tiles.get(this.index)?.focus({ preventScroll: true });
  }

  move(step: -1 | 1): boolean {
    const next = this.index + step;
    if (next < 0 || next >= this.size) return false;
    this.index = next;
    this.focus();
    return true;
  }

  private render() {
    this.track.style.transform = `translateX(${-this.index * TILE_STEP}px)`;
    const first = this.live ? Math.max(0, this.index - BEFORE) : 0;
    const last = this.live ? Math.min(this.size - 1, this.index + AFTER) : -1;
    for (const [index, tile] of this.tiles)
      if (index < first || index > last) {
        tile.remove();
        this.tiles.delete(index);
      } else tile.classList.toggle("is-past", index < this.index);
    // New tiles go in index order, so Tab and assistive technology follow the row.
    let next: HTMLButtonElement | null = null;
    for (let index = last; index >= first; index--) {
      const kept = this.tiles.get(index);
      if (kept) {
        next = kept;
        continue;
      }
      const tile = this.tile(index);
      tile.dataset.index = String(index);
      tile.style.left = `${index * TILE_STEP}px`;
      tile.classList.toggle("is-past", index < this.index);
      this.tiles.set(index, tile);
      this.track.insertBefore(tile, next);
      next = tile;
    }
  }

  private tile(index: number): HTMLButtonElement {
    const { titles, more, missing, open } = this.options;
    const title = titles[index];
    if (title)
      return posterTile(
        title,
        missing,
        () => open(title),
        this.options.note?.(title),
        this.options.progress?.(title),
      );
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "tile tile-more focusable";
    const surface = document.createElement("span");
    surface.className = "poster poster-more";
    const label = document.createElement("span");
    label.className = "poster-more-label";
    label.textContent = text().more;
    const count = document.createElement("span");
    count.className = "caption";
    const total = more?.total ?? 0;
    count.textContent = counted(total, text().title, text().titles);
    surface.append(label, count);
    tile.append(surface);
    tile.addEventListener("click", () => more?.open());
    return tile;
  }
}
