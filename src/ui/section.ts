import type { Category, Movie, Series } from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { Kind, Shelf } from "../store/library";
import { Ambient } from "./ambient";
import type { App } from "./app";
import { firstVisibleRow, gridStart, moveInGrid, type GridFocus } from "./grid";
import type { Key } from "./keys";
import { nameContent } from "./names";
import { Rail, type Destination } from "./rail";
import { search } from "./search";
import type { Screen } from "./stack";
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
  /** Menu destinations; an entry without one is left out of the menu. */
  openSection?: (app: App, kind: Kind) => Screen;
  openAccount?: (app: App) => Screen;
  openLanguages?: (app: App) => Screen;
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
    image.loading = "lazy";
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
 * A section (Movies or Series): the menu with the section's categories, a six-column
 * poster grid with two visible rows, and a footer naming the focused title (U1, C2, C4).
 * Back goes from the grid to the applied category in the menu, then to Home.
 */
export function section(
  app: App,
  kind: Kind,
  options: SectionOptions = {},
): Screen {
  const now = () => (options.now ?? Date.now)();
  const element = document.createElement("section");
  element.className = "screen section";

  const ambient = new Ambient();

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
  header.append(heading);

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

  let shelf: Shelf<Kind> | null = null;
  let categories: (Category | null)[] = [null];
  let applied = 0;
  let titles: Title[] = [];
  let focus: GridFocus = gridStart(0, COLUMNS);
  let firstRow = 0;
  let zone: "status" | "menu" | "grid" = "status";
  let tiles: HTMLButtonElement[] = [];
  let loading: AbortController | null = null;
  let revalidating: AbortController | null = null;
  let started = false;
  const missing = new Set<string>();
  const openDetail = options.open;
  const other: Kind = kind === "movies" ? "series" : "movies";

  const entries: Destination[] = [];
  if (openDetail) entries.push("search");
  entries.push("home");
  // Movies always come first, whichever section is open.
  for (const place of ["movies", "series"] as const)
    if (place === kind || options.openSection) entries.push(place);
  if (options.openAccount) entries.push("account");
  if (options.openLanguages) entries.push("languages");
  const rail = new Rail({
    place: kind,
    entries,
    describe: { search: `Rechercher dans ${SECTION_NAMES[kind]}` },
    go(destination) {
      if (destination === kind) return leaveMenu();
      if (destination === "home") {
        app.stack.dismiss(screen);
        return;
      }
      if (destination === "search") {
        if (shelf && openDetail) {
          revalidating?.abort();
          revalidating = null;
          app.stack.push(search(app, shelf, openDetail, replaceShelf));
        }
        return;
      }
      if (destination === other && options.openSection) {
        // A section replaces its sibling, so Back from either returns to Home.
        const next = options.openSection(app, other);
        app.stack.dismiss(screen);
        app.stack.push(next);
        return;
      }
      const child =
        destination === "account"
          ? options.openAccount?.(app)
          : destination === "languages"
            ? options.openLanguages?.(app)
            : undefined;
      if (child) app.stack.push(child);
    },
  });

  element.append(ambient.element, header, grid, footer, rail.element);

  // Focus moved by other means (pointer, Tab) updates the remembered position, so the
  // next arrow or Back starts from the control that actually has focus.
  element.addEventListener("focusin", (event) => {
    const target = event.target as HTMLElement;
    if (rail.element.contains(target)) {
      zone = "menu";
    } else if (status.element.contains(target)) {
      zone = "status";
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
      ambient.dispose();
    },
  };

  function restoreFocus() {
    if (zone === "grid" && titles.length > 0) focusTile();
    else if (zone === "menu") focusMenu();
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
      renderCategories();
      // A menu entry explored while the list loaded keeps focus, as on a reload.
      const destination = exploredDestination();
      apply(0, false);
      if (destination && app.stack.isTop(screen)) rail.focusAt(destination);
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
    // A menu entry or a category being explored without being applied keeps focus.
    const exploring = zone === "menu" ? rail.exploredCategory : -1;
    const explored = exploring >= 0 ? categories[exploring] : undefined;
    const destination = exploredDestination();
    const messages: string[] = [];

    shelf = next;
    info.textContent = coverage(next, now());
    categories = [null, ...(next.categories?.items ?? [])];
    renderCategories();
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
    if (destination) {
      if (app.stack.isTop(screen)) rail.focusAt(destination);
    } else if (explored !== undefined) {
      const index = categories.findIndex(
        (item) => (item?.id ?? null) === (explored?.id ?? null),
      );
      if (index >= 0 && app.stack.isTop(screen)) rail.focusAt(index);
    }
    notice.textContent = messages.join(" ");
    notice.hidden = messages.length === 0;
  }

  /** The menu entry being explored without being applied, if focus is in the menu. */
  function exploredDestination() {
    return zone === "menu" ? rail.exploredDestination : undefined;
  }

  function renderCategories() {
    rail.setCategories(
      categories.map((category) =>
        category ? categoryName(category) : "Tout",
      ),
      (index) => apply(index, true),
    );
  }

  /** Applies a category; with `enter`, focus moves to its first poster when it has one. */
  function apply(index: number, enter: boolean) {
    if (!shelf) return;
    applied = index;
    rail.setApplied(index);
    notice.hidden = true;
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
      zone = "menu";
      updateFooter();
      if (app.stack.isTop(screen)) focusApplied();
      return;
    }
    status.set(null);
    renderTiles();
    zone = enter ? "grid" : "menu";
    if (app.stack.isTop(screen)) {
      if (enter) focusTile();
      else focusApplied();
    }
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
      label.append(...nameContent(titleName(item)));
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
    zone = "menu";
    rail.focusApplied();
    updateFooter();
  }

  function focusMenu() {
    rail.focus();
    updateFooter();
  }

  /** Leaves the menu for the posters, or for the status action while there are none. */
  function leaveMenu(): boolean {
    if (titles.length > 0) {
      zone = "grid";
      focusTile();
      return true;
    }
    if (status.element.querySelector("button")) {
      zone = "status";
      status.focus();
      return true;
    }
    return false;
  }

  function updateFooter() {
    const item = zone === "grid" ? titles[focus.index] : undefined;
    if (item) {
      footerTitle.replaceChildren(...nameContent(titleName(item)));
      position.textContent = `${(focus.index + 1).toLocaleString("fr-FR")} sur ${titles.length.toLocaleString("fr-FR")}`;
    } else {
      const category = categories[applied];
      footerTitle.replaceChildren(
        ...nameContent(category ? categoryName(category) : "Tout"),
      );
      position.textContent = shelf ? plural(titles.length, "titre") : "";
    }
    ambient.show(item && !missing.has(item.id) ? item.poster : null);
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
    if (zone === "menu") {
      if (key === "up" || key === "down")
        return rail.move(key === "up" ? -1 : 1);
      if (key === "right") return leaveMenu();
      // Back from the menu leaves the section.
      return false;
    }
    if (zone === "status") {
      if (key === "left") {
        focusApplied();
        return true;
      }
      return false;
    }
    if (key === "back") {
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
      // Left of the first column opens the menu on the applied category.
      if (key === "left") {
        focusApplied();
        return true;
      }
    }
    return false;
  }

  return screen;
}
