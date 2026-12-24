import { counted, formatCount, messages as localized } from "./i18n";
import type { Category, Ref } from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { Kind, Shelf } from "../store/library";
import { Ambient } from "./ambient";
import type { App } from "./app";
import { favoritesLabel, favoritesRow } from "./favorites";
import { firstVisibleRow, gridStart, moveInGrid, type GridFocus } from "./grid";
import type { Key } from "./keys";
import { nameContent } from "./names";
import { Rail, type Destination } from "./rail";
import { search } from "./search";
import type { Screen } from "./stack";
import { failureMessage, isRecoverable, StatusView } from "./status";
import { posterTile, titleName, type MissingArt, type Title } from "./tile";

export const COLUMNS = 6;
const ROWS = 2;
/** C4: a list older than this is reloaded when its section is shown again. */
const FRESH_MS = 24 * 3_600_000;
const FAVORITES = Symbol("favorites");
type Filter = Category | null | typeof FAVORITES;

const text = localized(
  {
    sections: { movies: "Films", series: "Séries" } as Record<Kind, string>,
    unnamedCategory: "Catégorie sans nom",
    unknownDate: "date inconnue",
    justNow: "à l’instant",
    minutesAgo: (n: number) => `il y a ${n} min`,
    hoursAgo: (n: number) => `il y a ${n} h`,
    daysAgo: (n: number) => `il y a ${n} j`,
    title: "titre",
    titles: "titres",
    categoryOnly: "listes par catégorie, liste complète non confirmée",
    someCategories: "certaines catégories indisponibles",
    ignoredEntries: (n: number) =>
      `${formatCount(n)} entrée${n > 1 ? "s" : ""} illisible${n > 1 ? "s" : ""} ignorée${n > 1 ? "s" : ""}`,
    noCategories: "catégories indisponibles",
    ignoredCategories: (n: number) =>
      `${formatCount(n)} catégorie${n > 1 ? "s" : ""} illisible${n > 1 ? "s" : ""} ignorée${n > 1 ? "s" : ""}`,
    offline: (age: string) => `hors ligne, liste ${age}`,
    updated: (age: string) => `mise à jour ${age}`,
    memoryOnly: "gardée en mémoire seulement",
    searchIn: (section: string) => `Rechercher dans ${section}`,
    categoryGone: (name: string) =>
      `La catégorie « ${name} » n’est plus disponible ; Tout est affiché.`,
    titleGone: (name: string) => `« ${name} » n’est plus dans la liste.`,
    all: "Tout",
    noneInAvailable: "Aucun titre trouvé dans les listes disponibles.",
    noneUsable:
      "Aucun titre utilisable ici : des entrées illisibles ont été ignorées, la liste est incomplète.",
    noneInCategory: "Aucun titre dans cette catégorie.",
    noneInSection: "Aucun titre dans cette section.",
    noFavorites: "Aucun favori disponible.",
    position: (index: string, total: string) => `${index} sur ${total}`,
  },
  {
    sections: { movies: "Films", series: "Series" },
    unnamedCategory: "Unnamed category",
    unknownDate: "date unknown",
    justNow: "just now",
    minutesAgo: (n: number) => `${n} min ago`,
    hoursAgo: (n: number) => `${n} h ago`,
    daysAgo: (n: number) => `${n} d ago`,
    title: "title",
    titles: "titles",
    categoryOnly: "lists by category, complete list not confirmed",
    someCategories: "some categories unavailable",
    ignoredEntries: (n: number) =>
      `${formatCount(n)} unreadable entr${n !== 1 ? "ies" : "y"} ignored`,
    noCategories: "categories unavailable",
    ignoredCategories: (n: number) =>
      `${formatCount(n)} unreadable categor${n !== 1 ? "ies" : "y"} ignored`,
    offline: (age: string) => `offline, list ${age}`,
    updated: (age: string) => `updated ${age}`,
    memoryOnly: "kept in memory only",
    searchIn: (section: string) => `Search in ${section}`,
    categoryGone: (name: string) =>
      `The category “${name}” is no longer available; All is shown.`,
    titleGone: (name: string) => `“${name}” is no longer in the list.`,
    all: "All",
    noneInAvailable: "No title found in the available lists.",
    noneUsable:
      "No usable title here: unreadable entries were ignored, the list is incomplete.",
    noneInCategory: "No title in this category.",
    noneInSection: "No title in this section.",
    noFavorites: "No favorite available.",
    position: (index: string, total: string) => `${index} of ${total}`,
  },
);

export interface SectionOptions {
  /** Builds the detail screen for a poster; without it OK on a poster does nothing. */
  open?: (title: Title) => Screen;
  /**
   * Category to open on, with focus on its first poster (Home's "Tout voir"). All is
   * applied instead, still with focus on its first poster, when the category is missing
   * or empty; null asks for All itself.
   */
  category?: Ref | null;
  /** Menu destinations; an entry without one is left out of the menu. */
  openSection?: (app: App, kind: Kind) => Screen;
  openAccount?: (app: App) => Screen;
  openLanguages?: (app: App) => Screen;
  now?: () => number;
}

function filterName(filter: Filter): string {
  if (filter === FAVORITES) return favoritesLabel();
  return filter ? (filter.name ?? text().unnamedCategory) : text().all;
}

function filterKey(filter: Filter) {
  return filter === FAVORITES ? FAVORITES : (filter?.id ?? null);
}

function titleCount(count: number): string {
  return counted(count, text().title, text().titles);
}

/** "il y a 3 h" for a list fetched three hours ago; unknown or future dates say so. */
export function age(savedAt: number, now: number): string {
  const minutes = Math.floor((now - savedAt) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0) return text().unknownDate;
  if (minutes < 1) return text().justNow;
  if (minutes < 60) return text().minutesAgo(minutes);
  if (minutes < 48 * 60) return text().hoursAgo(Math.floor(minutes / 60));
  return text().daysAgo(Math.floor(minutes / (24 * 60)));
}

/** Coverage and age of a shelf (C2, C4): what is known, what was left out, how old. */
export function coverage(shelf: Shelf<Kind>, now: number): string {
  const parts = [titleCount(shelf.titles.items.length)];
  if (shelf.titles.categoryOnly) parts.push(text().categoryOnly);
  if (shelf.categoryError) parts.push(text().someCategories);
  if (shelf.titles.omitted > 0)
    parts.push(text().ignoredEntries(shelf.titles.omitted));
  if (shelf.categories === null) parts.push(text().noCategories);
  else if (shelf.categories.omitted > 0)
    parts.push(text().ignoredCategories(shelf.categories.omitted));
  if (shelf.refreshError) {
    parts.push(text().offline(age(shelf.savedAt, now)));
  } else {
    parts.push(text().updated(age(shelf.savedAt, now)));
  }
  if (!shelf.stored) parts.push(text().memoryOnly);
  return parts.join(" · ");
}

/**
 * A section (Movies or Series): the menu with the section's categories, a six-column
 * poster grid with two visible rows, and a footer giving the focused poster's position, or the
 * applied category with its count (U1, C2, C4).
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
  title.textContent = text().sections[kind];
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
  let categories: Filter[] = [null];
  let favorites: Title[] = [];
  let applied = 0;
  let titles: Title[] = [];
  let focus: GridFocus = gridStart(0, COLUMNS);
  let firstRow = 0;
  let zone: "status" | "menu" | "grid" | "empty-favorites" = "status";
  let tiles: HTMLButtonElement[] = [];
  let loading: AbortController | null = null;
  let revalidating: AbortController | null = null;
  let started = false;
  const missing: MissingArt = new Set();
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
    describe: { search: text().searchIn(text().sections[kind]) },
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
          app.stack.push(
            search(app, {
              kinds: [kind],
              shelves: { [kind]: shelf },
              open: (_, title) => openDetail(title),
              onReload: replaceShelf,
            }),
          );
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
      if (zone !== "empty-favorites") zone = "status";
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
      if (shelf) {
        const current = visibleFavorites(shelf);
        if (
          current.length !== favorites.length ||
          current.some((item, i) => item.id !== favorites[i].id)
        )
          replaceShelf(shelf, current);
        else info.textContent = coverage(shelf, now());
      }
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
      const destination = exploredDestination();
      loadFilters(result, visibleFavorites(result));
      // A menu entry explored while the list loaded keeps focus, as on a reload.
      const wanted =
        options.category === undefined
          ? -1
          : options.category === null
            ? 0
            : categories.findIndex(
                (item) => filterKey(item) === options.category,
              );
      if (
        wanted === 0 ||
        (wanted > 0 &&
          app.library().titlesIn(result, options.category ?? null).length > 0)
      )
        apply(wanted, true);
      // Home's "Tout voir" still lands on the posters when its category is gone.
      else apply(0, options.category !== undefined);
      // The explored entry keeps focus, even under a screen it opened: Back returns to it.
      if (destination) {
        zone = "menu";
        if (app.stack.isTop(screen)) rail.focusAt(destination);
        updateFooter();
      }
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

  function visibleFavorites(next: Shelf<Kind>) {
    return openDetail
      ? favoritesRow(app, { [kind]: next }).titles.map(({ title }) => title)
      : [];
  }

  function loadFilters(next: Shelf<Kind>, visible: Title[]) {
    favorites = visible;
    categories = [
      null,
      ...(favorites.length ? ([FAVORITES] as const) : []),
      ...(next.categories?.items ?? []),
    ];
    rail.setCategories(categories.map(filterName), (index) =>
      apply(index, true),
    );
  }

  function replaceShelf(next: Shelf<Kind>, visible = visibleFavorites(next)) {
    const previousZone = zone;
    const previousCategory =
      zone === "empty-favorites" ? FAVORITES : (categories[applied] ?? null);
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
    loadFilters(next, visible);
    let index = categories.findIndex(
      (item) => filterKey(item) === filterKey(previousCategory),
    );
    if (index < 0) {
      if (
        previousCategory === FAVORITES &&
        (previousZone === "grid" || previousZone === "empty-favorites")
      ) {
        showEmptyFavorites();
        return;
      }
      index = 0;
      messages.push(text().categoryGone(filterName(previousCategory)));
    }
    apply(index, previousZone === "empty-favorites");
    const same = previousTitle
      ? titles.findIndex((item) => item.id === previousTitle.id)
      : -1;
    if (previousZone === "grid" && previousTitle && same < 0)
      messages.push(text().titleGone(titleName(previousTitle)));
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
        (item) => filterKey(item) === filterKey(explored),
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

  function showEmptyFavorites() {
    zone = "empty-favorites";
    applied = 0;
    rail.setApplied(0);
    notice.hidden = true;
    titles = [];
    tiles = [];
    status.set({
      kind: "error",
      message: text().noFavorites,
      leave: () => apply(0, false),
    });
    grid.replaceChildren(status.element);
    updateFooter();
    if (app.stack.isTop(screen)) status.focus();
  }

  /** Applies a category; with `enter`, focus moves to its first poster when it has one. */
  function apply(index: number, enter: boolean) {
    if (!shelf) return;
    applied = index;
    rail.setApplied(index);
    notice.hidden = true;
    const category = categories[index];
    titles =
      category === FAVORITES
        ? favorites
        : app.library().titlesIn(shelf, category?.id ?? null);
    focus = gridStart(0, COLUMNS);
    firstRow = 0;
    if (titles.length === 0) {
      status.set({
        kind: "notice",
        message:
          shelf.refreshError && shelf.titles.items.length === 0
            ? failureMessage(shelf.refreshError)
            : shelf.titles.categoryOnly
              ? text().noneInAvailable
              : shelf.titles.omitted > 0
                ? text().noneUsable
                : category
                  ? text().noneInCategory
                  : text().noneInSection,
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
      const tile = posterTile(item, missing, () => open(start + offset));
      tile.dataset.index = String(start + offset);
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
    // A focused title is named once, under its poster: the footer then only counts.
    footerTitle.hidden = !!item;
    if (zone === "empty-favorites") {
      footerTitle.textContent = favoritesLabel();
      position.textContent = "";
    } else if (item) {
      footerTitle.replaceChildren();
      position.textContent = text().position(
        formatCount(focus.index + 1),
        formatCount(titles.length),
      );
    } else {
      const category = categories[applied];
      footerTitle.replaceChildren(...nameContent(filterName(category ?? null)));
      position.textContent = shelf ? titleCount(titles.length) : "";
    }
    const art = item?.poster;
    ambient.show(art && !missing.has(art) ? art : null);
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
    if (zone === "empty-favorites") {
      if (key !== "back" && key !== "left") return false;
      apply(0, false);
      return true;
    }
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
