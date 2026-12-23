import type { Category, Movie, Series } from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { Kind, Shelf } from "../store/library";
import type { App } from "./app";
import { firstVisibleRow, gridStart, moveInGrid, type GridFocus } from "./grid";
import type { Key } from "./keys";
import { search } from "./search";
import { action, clippedLabel, FocusList, type Screen } from "./stack";
import { failureMessage, isRecoverable, StatusView } from "./status";

export const COLUMNS = 6;
const ROWS = 2;
/** C4: a list older than this is reloaded when its section is shown again. */
const FRESH_MS = 24 * 3_600_000;

const SECTION_NAMES: Record<Kind, string> = {
  movies: "Films",
  series: "Séries",
};

export type Title = Movie | Series;

export interface SectionOptions {
  /** Builds the detail screen for a poster; without it OK on a poster does nothing. */
  open?: (title: Title) => Screen;
  now?: () => number;
}

export function titleName(title: Title): string {
  return title.name ?? "Sans titre";
}

function categoryName(category: Category): string {
  return category.name ?? "Catégorie sans nom";
}

function plural(count: number, word: string): string {
  return `${count.toLocaleString("fr-FR")} ${word}${count > 1 ? "s" : ""}`;
}

/** "il y a 3 h" for a list fetched three hours ago; unknown or future dates say so. */
export function age(savedAt: number, now: number): string {
  const minutes = Math.floor((now - savedAt) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0) return "date inconnue";
  if (minutes < 1) return "à l’instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  if (minutes < 48 * 60) return `il y a ${Math.floor(minutes / 60)} h`;
  return `il y a ${Math.floor(minutes / (24 * 60))} j`;
}

/** Coverage and age of a shelf (C2, C4): what is known, what was left out, how old. */
export function coverage(shelf: Shelf<Kind>, now: number): string {
  const parts = [plural(shelf.titles.items.length, "titre")];
  if (shelf.titles.categoryOnly)
    parts.push("listes par catégorie, liste complète non confirmée");
  if (shelf.categoryError) parts.push("certaines catégories indisponibles");
  if (shelf.titles.omitted > 0)
    parts.push(
      `${plural(shelf.titles.omitted, "entrée")} illisible${shelf.titles.omitted > 1 ? "s" : ""} ignorée${shelf.titles.omitted > 1 ? "s" : ""}`,
    );
  if (shelf.categories === null) parts.push("catégories indisponibles");
  else if (shelf.categories.omitted > 0)
    parts.push(
      `${plural(shelf.categories.omitted, "catégorie")} illisible${shelf.categories.omitted > 1 ? "s" : ""} ignorée${shelf.categories.omitted > 1 ? "s" : ""}`,
    );
  if (shelf.refreshError) {
    parts.push(`hors ligne, liste ${age(shelf.savedAt, now)}`);
  } else {
    parts.push(`mise à jour ${age(shelf.savedAt, now)}`);
  }
  if (!shelf.stored) parts.push("gardée en mémoire seulement");
  return parts.join(" · ");
}

function poster(title: Title, onMissing: () => void): HTMLElement {
  if (title.poster) {
    const image = document.createElement("img");
    image.alt = "";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", onMissing, { once: true });
    image.src = title.poster;
    return image;
  }
  const placeholder = document.createElement("span");
  placeholder.className = "poster-placeholder";
  placeholder.textContent = titleName(title);
  return placeholder;
}

/**
 * A section (Movies or Series): category strip, six-column poster grid with two visible
 * rows, and a footer naming the focused title (U1, C2, C4). Back goes from the grid to the
 * applied category, then to Home.
 */
export function section(
  app: App,
  kind: Kind,
  options: SectionOptions = {},
): Screen {
  const now = () => (options.now ?? Date.now)();
  const element = document.createElement("section");
  element.className = "screen section";

  const backdrop = document.createElement("img");
  backdrop.className = "backdrop";
  backdrop.alt = "";
  backdrop.referrerPolicy = "no-referrer";
  backdrop.hidden = true;
  backdrop.addEventListener("error", () => (backdrop.hidden = true));

  const header = document.createElement("header");
  header.className = "section-header";
  const heading = document.createElement("div");
  heading.className = "section-heading";
  const title = document.createElement("h1");
  title.textContent = SECTION_NAMES[kind];
  const info = document.createElement("p");
  info.className = "caption";
  // Explains what a background reload changed under the viewer.
  const notice = document.createElement("p");
  notice.className = "caption";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  heading.append(title, info, notice);
  const strip = document.createElement("div");
  strip.className = "strip";
  header.append(heading, strip);

  const grid = document.createElement("div");
  grid.className = "poster-grid";
  const status = new StatusView();
  grid.append(status.element);

  const footer = document.createElement("footer");
  footer.className = "section-footer";
  const footerTitle = document.createElement("p");
  footerTitle.className = "footer-title";
  const position = document.createElement("p");
  position.className = "caption";
  footer.append(footerTitle, position);

  element.append(backdrop, header, grid, footer);

  let shelf: Shelf<Kind> | null = null;
  let categories: (Category | null)[] = [null];
  let applied = 0;
  let titles: Title[] = [];
  let focus: GridFocus = gridStart(0, COLUMNS);
  let firstRow = 0;
  let zone: "status" | "strip" | "grid" = "status";
  let chips = new FocusList([]);
  let tiles: HTMLButtonElement[] = [];
  let loading: AbortController | null = null;
  let revalidating: AbortController | null = null;
  let started = false;
  const missing = new Set<string>();
  const openDetail = options.open;
  const searchButton =
    openDetail &&
    action("Rechercher", () => {
      if (shelf) {
        revalidating?.abort();
        revalidating = null;
        app.stack.push(search(app, shelf, openDetail, replaceShelf));
      }
    });
  if (searchButton) {
    searchButton.classList.add("chip");
    searchButton.setAttribute(
      "aria-label",
      `Rechercher dans ${SECTION_NAMES[kind]}`,
    );
  }
  const firstCategory = searchButton ? 1 : 0;

  // Focus moved by other means (pointer, Tab) updates the remembered position, so the
  // next arrow or Back starts from the control that actually has focus.
  element.addEventListener("focusin", (event) => {
    const target = event.target as HTMLElement;
    const chip = chips.items.indexOf(target);
    if (chip >= 0) {
      chips.index = chip;
      zone = "strip";
    } else if (target.classList.contains("tile")) {
      const index = Number(target.dataset.index);
      if (index !== focus.index) focus = { index, column: index % COLUMNS };
      zone = "grid";
    } else {
      return;
    }
    updateFooter();
  });

  const screen: Screen = {
    element,
    show() {
      if (!started) {
        started = true;
        void load(false);
        return;
      }
      if (shelf) info.textContent = coverage(shelf, now());
      restoreFocus();
      // An unknown (NaN) or future date counts as expired (C4).
      const listAge = shelf ? now() - shelf.savedAt : NaN;
      if (
        shelf &&
        !loading &&
        !revalidating &&
        !(listAge >= 0 && listAge < FRESH_MS)
      )
        void revalidate();
    },
    handleKey,
    dispose() {
      loading?.abort();
      revalidating?.abort();
    },
  };

  function restoreFocus() {
    if (zone === "grid" && titles.length > 0) focusTile();
    else if (zone === "strip") focusChip();
    else status.focus();
  }

  async function load(refresh: boolean) {
    loading?.abort();
    revalidating?.abort();
    revalidating = null;
    const controller = new AbortController();
    loading = controller;
    zone = "status";
    status.set({
      kind: "loading",
      cancel: () => app.stack.dismiss(screen),
    });
    grid.replaceChildren(status.element);
    if (app.stack.isTop(screen)) status.focus();
    try {
      const result = await app
        .library()
        .load(kind, { signal: controller.signal, refresh });
      if (controller.signal.aborted || !app.stack.contains(screen)) return;
      shelf = result;
      info.textContent = coverage(result, now());
      categories = [null, ...(result.categories?.items ?? [])];
      renderStrip();
      apply(0, false);
    } catch (error) {
      if (controller.signal.aborted || !app.stack.contains(screen)) return;
      if (error instanceof XtreamError && error.kind === "canceled") return;
      if (error instanceof XtreamError && error.kind === "refused") {
        app.sessionRefused();
        return;
      }
      status.set({
        kind: "error",
        message: failureMessage(error),
        retry: isRecoverable(error) ? () => void load(true) : undefined,
        leave: () => app.stack.dismiss(screen),
      });
      if (app.stack.isTop(screen)) status.focus();
    } finally {
      if (loading === controller) loading = null;
    }
  }

  /**
   * Reloads an expired list while the current one stays on screen (C4). The applied
   * category, the focused title (by identity, C3) and the visible rows are kept.
   */
  async function revalidate() {
    const controller = new AbortController();
    revalidating = controller;
    try {
      const result = await app
        .library()
        .load(kind, { signal: controller.signal, refresh: true });
      if (controller.signal.aborted || !app.stack.contains(screen)) return;
      replaceShelf(result);
    } catch (error) {
      if (controller.signal.aborted || !app.stack.contains(screen)) return;
      if (error instanceof XtreamError && error.kind === "canceled") return;
      if (error instanceof XtreamError && error.kind === "refused") {
        app.sessionRefused();
        return;
      }
      // Without a stored fallback the list on screen stays, stated as offline.
      if (shelf) {
        shelf = {
          ...shelf,
          refreshError:
            error instanceof XtreamError ? error : new XtreamError("invalid"),
        };
        info.textContent = coverage(shelf, now());
      }
    } finally {
      if (revalidating === controller) revalidating = null;
    }
  }

  function replaceShelf(next: Shelf<Kind>) {
    const previousCategory = categories[applied] ?? null;
    const previousZone = zone;
    const previousFocus = focus;
    const previousTitle = titles[focus.index];
    const previousFirstRow = firstRow;
    // A chip being explored without being applied keeps focus if it survives.
    const explored =
      zone === "strip" ? categories[chips.index - firstCategory] : undefined;
    const searching =
      !!searchButton && zone === "strip" && chips.current === searchButton;
    const messages: string[] = [];

    shelf = next;
    info.textContent = coverage(next, now());
    categories = [null, ...(next.categories?.items ?? [])];
    renderStrip();
    let index = previousCategory
      ? categories.findIndex((item) => item?.id === previousCategory.id)
      : 0;
    if (index < 0) {
      index = 0;
      messages.push(
        `La catégorie « ${categoryName(previousCategory!)} » n’est plus disponible ; Tout est affiché.`,
      );
    }
    apply(index, false);
    const same = previousTitle
      ? titles.findIndex((item) => item.id === previousTitle.id)
      : -1;
    if (previousZone === "grid" && previousTitle && same < 0)
      messages.push(
        `« ${titleName(previousTitle)} » n’est plus dans la liste.`,
      );
    if (titles.length > 0 && previousTitle) {
      if (same === previousFocus.index) focus = previousFocus;
      else if (same >= 0) focus = gridStart(same, COLUMNS);
      else
        focus = gridStart(
          Math.min(previousFocus.index, titles.length - 1),
          COLUMNS,
        );
      const lastRow = Math.floor((titles.length - 1) / COLUMNS);
      firstRow = Math.max(0, Math.min(previousFirstRow, lastRow - ROWS + 1));
      renderTiles();
      if (previousZone === "grid") {
        zone = "grid";
        if (app.stack.isTop(screen)) focusTile();
      }
      updateFooter();
    }
    if (searching) {
      chips.index = 0;
      if (app.stack.isTop(screen)) focusChip();
    } else if (explored !== undefined) {
      const chip = categories.findIndex(
        (item) => (item?.id ?? null) === (explored?.id ?? null),
      );
      if (chip >= 0) {
        chips.index = chip + firstCategory;
        if (app.stack.isTop(screen)) focusChip();
      }
    }
    notice.textContent = messages.join(" ");
    notice.hidden = messages.length === 0;
  }

  function renderStrip() {
    const buttons = categories.map((category, index) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip focusable";
      chip.append(clippedLabel(category ? categoryName(category) : "Tout"));
      chip.addEventListener("click", () => apply(index, true));
      return chip;
    });
    if (searchButton) buttons.unshift(searchButton);
    strip.replaceChildren(...buttons);
    chips = new FocusList(buttons, firstCategory);
  }

  /** Applies a category; with `enter`, focus moves to its first poster when it has one. */
  function apply(index: number, enter: boolean) {
    if (!shelf) return;
    applied = index;
    chips.index = index + firstCategory;
    notice.hidden = true;
    chips.items
      .slice(firstCategory)
      .forEach((chip, i) =>
        chip.setAttribute("aria-pressed", String(i === index)),
      );
    const category = categories[index];
    titles = app
      .library()
      .titlesIn(shelf, category ? category.id : null) as Title[];
    focus = gridStart(0, COLUMNS);
    firstRow = 0;
    if (titles.length === 0) {
      status.set({
        kind: "notice",
        message:
          shelf.refreshError && shelf.titles.items.length === 0
            ? failureMessage(shelf.refreshError)
            : shelf.titles.categoryOnly
              ? "Aucun titre trouvé dans les listes disponibles."
              : shelf.titles.omitted > 0
                ? "Aucun titre utilisable ici : des entrées illisibles ont été ignorées, la liste est incomplète."
                : category
                  ? "Aucun titre dans cette catégorie."
                  : "Aucun titre dans cette section.",
      });
      grid.replaceChildren(status.element);
      zone = "strip";
      updateFooter();
      if (app.stack.isTop(screen)) focusApplied();
      return;
    }
    status.set(null);
    renderTiles();
    zone = enter ? "grid" : "strip";
    if (app.stack.isTop(screen)) restoreFocus();
    updateFooter();
  }

  function renderTiles() {
    const start = firstRow * COLUMNS;
    tiles = titles.slice(start, start + ROWS * COLUMNS).map((item, offset) => {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "tile focusable";
      tile.dataset.index = String(start + offset);
      const art = document.createElement("span");
      art.className = "poster";
      const fallback = () => {
        missing.add(item.id);
        art.replaceChildren(poster({ ...item, poster: null }, () => {}));
      };
      art.append(
        poster(
          missing.has(item.id) ? { ...item, poster: null } : item,
          fallback,
        ),
      );
      const label = document.createElement("span");
      label.className = "tile-label";
      label.textContent = titleName(item);
      tile.append(art, label);
      tile.addEventListener("click", () => open(start + offset));
      return tile;
    });
    grid.replaceChildren(...tiles);
  }

  function focusTile() {
    const row = Math.floor(focus.index / COLUMNS);
    const first = firstVisibleRow(row, firstRow, ROWS);
    if (first !== firstRow || tiles.length === 0) {
      firstRow = first;
      renderTiles();
    }
    tiles[focus.index - firstRow * COLUMNS]?.focus();
    updateFooter();
  }

  function focusApplied() {
    chips.index = applied + firstCategory;
    focusChip();
  }

  function focusChip() {
    chips.focus();
    chips.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    updateFooter();
  }

  function updateFooter() {
    const item = zone === "grid" ? titles[focus.index] : undefined;
    if (item) {
      footerTitle.textContent = titleName(item);
      position.textContent = `${(focus.index + 1).toLocaleString("fr-FR")} sur ${titles.length.toLocaleString("fr-FR")}`;
    } else {
      const category = categories[applied];
      footerTitle.textContent = category ? categoryName(category) : "Tout";
      position.textContent = shelf ? plural(titles.length, "titre") : "";
    }
    const art = item && !missing.has(item.id) ? item.poster : null;
    if (art) {
      if (backdrop.getAttribute("src") !== art) backdrop.src = art;
      backdrop.hidden = false;
    } else {
      backdrop.hidden = true;
    }
  }

  function open(index: number) {
    const item = titles[index];
    if (!item || !options.open) return;
    // Opening the focused poster keeps the followed column (U1); a click elsewhere resets it.
    if (index !== focus.index) focus = { index, column: index % COLUMNS };
    zone = "grid";
    app.stack.push(options.open(item));
  }

  function handleKey(key: Key): boolean {
    if (zone === "strip") {
      if (key === "left" || key === "right") {
        const moved = chips.move(key === "left" ? -1 : 1);
        if (moved)
          chips.current?.scrollIntoView({
            block: "nearest",
            inline: "nearest",
          });
        return moved;
      }
      if (key === "down" && titles.length > 0) {
        zone = "grid";
        focusTile();
        return true;
      }
      return false;
    }
    if (zone === "grid") {
      if (key === "back") {
        zone = "strip";
        focusApplied();
        return true;
      }
      if (key === "up" || key === "down" || key === "left" || key === "right") {
        const next = moveInGrid(focus, titles.length, COLUMNS, key);
        if (next) {
          focus = next;
          focusTile();
          return true;
        }
        if (key === "up") {
          zone = "strip";
          focusApplied();
          return true;
        }
        return false;
      }
    }
    return false;
  }

  return screen;
}
