import type { Movie, Series } from "../api/catalog";
import { XtreamError } from "../api/errors";
import {
  normalizeTitle,
  rankTitles,
  titleKey,
  type TitleKey,
} from "../api/title-prefix";
import type { Kind, Shelf } from "../store/library";
import { Ambient } from "./ambient";
import type { App } from "./app";
import { PosterRow } from "./row";
import { counted, formatCount, messages } from "./i18n";
import { keyboard } from "./sign-in";
import { action, clippedLabel, type Screen } from "./stack";
import { type MissingArt } from "./tile";

type Match = { title: Movie | Series; key: TitleKey };
/** Focus stops, top to bottom: the query, Retry when a read failed, then each result row. */
type Zone = "field" | "retry" | Kind;

/** Space between the tops of two result rows, in px (as Home's rows). */
const ROW_STRIDE = 480;

const text = messages(
  {
    rows: { movies: "Films", series: "Séries" } as Record<Kind, string>,
    headingBoth: "Rechercher un film ou une série",
    headingMovies: "Rechercher un film",
    headingSeries: "Rechercher une série",
    field: "Titre",
    fieldValue: (value: string) => `Titre : ${value}`,
    prompt: "Saisir un mot ou une partie du titre",
    retry: "Réessayer le chargement",
    loading: "Chargement du catalogue…",
    unavailable: "Le catalogue est indisponible.",
    hintBoth: "Saisissez un mot ou une partie d’un titre de film ou de série.",
    hintMovies: "Saisissez un mot ou une partie d’un titre de film.",
    hintSeries: "Saisissez un mot ou une partie d’un titre de série.",
    noneInAvailable: "Aucun titre trouvé dans les listes disponibles.",
    none: "Aucun titre trouvé.",
    found: (count: number) =>
      `${formatCount(count)} titre${count > 1 ? "s" : ""} trouvé${count > 1 ? "s" : ""}.`,
    categoryOnly: "Listes par catégorie : liste complète non confirmée.",
    partial: "Résultats issus d’un catalogue partiel ou ancien.",
    notRefreshed: "Certaines listes n’ont pas pu être actualisées.",
    results: "Résultats",
    title: "titre",
    titles: "titres",
    position: (index: string, total: string) => `${index} sur ${total}`,
  },
  {
    rows: { movies: "Films", series: "Series" },
    headingBoth: "Search for a film or a series",
    headingMovies: "Search for a film",
    headingSeries: "Search for a series",
    field: "Title",
    fieldValue: (value: string) => `Title: ${value}`,
    prompt: "Type a word or part of the title",
    retry: "Retry loading",
    loading: "Loading the catalog…",
    unavailable: "The catalog is unavailable.",
    hintBoth: "Type a word or part of a film or series title.",
    hintMovies: "Type a word or part of a film title.",
    hintSeries: "Type a word or part of a series title.",
    noneInAvailable: "No title found in the available lists.",
    none: "No title found.",
    found: (count: number) =>
      `${formatCount(count)} title${count !== 1 ? "s" : ""} found.`,
    categoryOnly: "Lists by category: complete list not confirmed.",
    partial: "Results from a partial or older catalog.",
    notRefreshed: "Some lists could not be refreshed.",
    results: "Results",
    title: "title",
    titles: "titles",
    position: (index: string, total: string) => `${index} of ${total}`,
  },
);

export interface SearchOptions {
  /** The catalogs searched, in row order: one from a section, both from Home. */
  kinds: Kind[];
  /** The lists already loaded; a missing one is read when the screen opens. */
  shelves: Partial<Record<Kind, Shelf<Kind>>>;
  open(kind: Kind, title: Movie | Series): Screen;
  /** Called with a list that Retry read again. */
  onReload?(shelf: Shelf<Kind>): void;
}

/** One searched catalog and its row of results. */
interface Group {
  kind: Kind;
  catalog: Match[];
  matches: Match[];
  row: PosterRow | null;
  loading?: AbortController;
  /** Whether a list has arrived, even an empty one. */
  loaded: boolean;
  failed: boolean;
  partial: boolean;
  categoryOnly: boolean;
}

/**
 * Search within one section (Films or Séries), or from Home across both. Results are rows
 * of posters that slide under a fixed focus, like Home rows, each named under its poster;
 * from Home, Films come first, then Séries, each only when it has results. The footer
 * gives the focused result's position.
 */
export function search(app: App, options: SearchOptions): Screen {
  const both = options.kinds.length > 1;
  const element = document.createElement("section");
  element.className = "screen search";
  const ambient = new Ambient();
  const header = document.createElement("header");
  header.className = "search-header";
  const heading = document.createElement("h1");
  heading.textContent = both
    ? text().headingBoth
    : options.kinds[0] === "movies"
      ? text().headingMovies
      : text().headingSeries;
  const summary = document.createElement("p");
  summary.className = "status-message";
  summary.setAttribute("role", "status");
  const results = document.createElement("div");
  results.className = "search-results";
  const column = document.createElement("div");
  column.className = "search-column";
  results.append(column);
  const footer = document.createElement("footer");
  footer.className = "search-footer";
  const position = document.createElement("span");
  position.className = "caption";
  footer.append(position);
  const missing: MissingArt = new Set();
  const groups: Group[] = options.kinds.map((kind) => ({
    kind,
    catalog: [],
    matches: [],
    row: null,
    loaded: false,
    failed: false,
    partial: false,
    categoryOnly: false,
  }));
  let query = "";
  let zone: Zone = "field";
  // The result row in view while the focus is on the query or Retry.
  let shown: Kind | undefined;
  const titleLabel = text().field;
  const searchPrompt = text().prompt;
  const field = action(titleLabel, () => {
    app.stack.push(
      keyboard(app, {
        label: titleLabel,
        concealed: false,
        native: true,
        get: () => query,
        set(value) {
          query = value;
          field.replaceChildren(clippedLabel(value || titleLabel));
          field.classList.toggle("is-empty", !value);
          field.setAttribute(
            "aria-label",
            value.trim() ? text().fieldValue(value) : searchPrompt,
          );
          shown = undefined;
          for (const group of groups) updateMatches(group);
          render(new Map());
        },
      }),
    );
  });
  field.classList.add("search-field", "is-empty");
  field.setAttribute("aria-label", searchPrompt);
  const retry = action(text().retry, () => {
    for (const group of groups)
      if (group.failed || !group.loaded) void load(group, true);
  });
  header.append(heading, field, summary, retry);
  element.append(ambient.element, header, results, footer);

  // Focus moved by other means (pointer, Tab) keeps the remembered stop in step.
  element.addEventListener("focusin", (event) => {
    const target = event.target as HTMLElement;
    if (target === field) zone = "field";
    else if (target === retry) zone = "retry";
    else {
      const group = groups.find((item) => item.row?.element.contains(target));
      if (!group?.row || !target.dataset.index) return;
      zone = group.kind;
      const at = Number(target.dataset.index);
      // Redraw so the newly focused poster is not left faded or off its slot.
      if (group.row.index !== at) {
        group.row.index = at;
        group.row.focus();
      }
      layout();
    }
  });

  const rows = () => groups.filter((group) => group.row);
  const failed = () => groups.some((group) => group.failed);

  function stops(): Zone[] {
    const list: Zone[] = ["field"];
    if (failed()) list.push("retry");
    for (const group of rows()) list.push(group.kind);
    return list;
  }

  /** The row under the focus, or the one in view while the focus is above the rows. */
  function current(): Group | undefined {
    const list = rows();
    return (
      list.find((group) => group.kind === zone) ??
      list.find((group) => group.kind === shown) ??
      list[0]
    );
  }

  function focusZone() {
    if (!stops().includes(zone)) zone = "field";
    const group = groups.find((item) => item.kind === zone);
    if (group?.row) {
      shown = group.kind;
      group.row.focus();
      layout();
    } else (zone === "retry" ? retry : field).focus({ preventScroll: true });
  }

  function updateMatches(group: Group) {
    group.matches = rankTitles(group.catalog, (entry) => entry.key, query);
  }

  function renderStatus() {
    const hasQuery = normalizeTitle(query).length > 0;
    const total = groups.reduce((sum, group) => sum + group.matches.length, 0);
    const partial = groups.some((group) => group.partial);
    const categoryOnly = groups.some((group) => group.categoryOnly);
    summary.textContent = groups.some((group) => group.loading)
      ? text().loading
      : failed() && groups.every((group) => group.catalog.length === 0)
        ? text().unavailable
        : [
            !hasQuery
              ? both
                ? text().hintBoth
                : options.kinds[0] === "movies"
                  ? text().hintMovies
                  : text().hintSeries
              : total === 0
                ? partial
                  ? text().noneInAvailable
                  : text().none
                : text().found(total),
            categoryOnly ? text().categoryOnly : "",
            partial && !categoryOnly ? text().partial : "",
            failed() && categoryOnly ? text().notRefreshed : "",
          ]
            .filter(Boolean)
            .join(" ");
  }

  /** Redraws the rows, each focused on its index in `at` (clamped), else the first. */
  function render(at: Map<Kind, number>) {
    retry.hidden = !failed();
    for (const group of groups) {
      if (group.matches.length === 0) {
        group.row = null;
        continue;
      }
      group.row = new PosterRow({
        key: `results:${group.kind}`,
        heading: [
          document.createTextNode(
            both ? text().rows[group.kind] : text().results,
          ),
        ],
        caption: both
          ? counted(group.matches.length, text().title, text().titles)
          : undefined,
        titles: group.matches.map((entry) => entry.title),
        open: (title) =>
          app.stack.push(options.open(group.kind, title as Movie | Series)),
        missing,
      });
      group.row.index = Math.max(
        0,
        Math.min(at.get(group.kind) ?? 0, group.matches.length - 1),
      );
      group.row.mount(true);
    }
    column.replaceChildren(...rows().map((group) => group.row!.element));
    layout();
    renderStatus();
  }

  /**
   * Places the rows one under the other and slides the column so the current row sits in
   * the results area; the others fade, as Home's rows past the focus do. The footer and
   * the ambient light follow the current row's focused result.
   */
  function layout() {
    const list = rows();
    const focused = current();
    const at = focused ? list.indexOf(focused) : 0;
    list.forEach((group, index) => {
      const row = group.row!.element;
      row.style.top = `${index * ROW_STRIDE}px`;
      row.classList.toggle("is-above", index < at);
      row.classList.toggle("is-below", index > at);
    });
    column.style.transform = `translateY(${-at * ROW_STRIDE}px)`;
    const row = focused?.row;
    const title = row?.title;
    footer.hidden = !title;
    if (!title || !row || !focused) {
      position.textContent = "";
      ambient.show(null);
      return;
    }
    position.textContent = text().position(
      formatCount(row.index + 1),
      formatCount(focused.matches.length),
    );
    const art = title.poster;
    ambient.show(art && !missing.has(art) ? art : null);
  }

  async function load(group: Group, refresh: boolean) {
    if (group.loading) return;
    const request = new AbortController();
    group.loading = request;
    renderStatus();
    try {
      const shelf = await app.library().load(group.kind, {
        signal: request.signal,
        refresh,
      });
      if (request.signal.aborted) return;
      group.loading = undefined;
      replaceCatalog(group, shelf);
      options.onReload?.(shelf);
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof XtreamError && error.kind === "refused") {
        app.sessionRefused();
        return;
      }
      group.failed = true;
      group.partial = true;
    } finally {
      if (group.loading === request) group.loading = undefined;
      if (!request.signal.aborted) {
        retry.hidden = !failed();
        renderStatus();
      }
    }
  }

  function replaceCatalog(group: Group, shelf: Shelf<Kind>) {
    const restoreFocus =
      app.stack.isTop(screen) && element.contains(document.activeElement);
    const wasRetry = zone === "retry";
    const indexes = new Map<Kind, number>();
    for (const other of groups)
      if (other !== group && other.row)
        indexes.set(other.kind, other.row.index);
    // Each row keeps its own title across a reload, wherever the focus is.
    const previous = group.row?.title;
    group.loaded = true;
    group.failed = !!(shelf.refreshError || shelf.categoryError);
    group.categoryOnly = shelf.titles.categoryOnly === true;
    group.partial =
      group.failed ||
      group.categoryOnly ||
      !shelf.fresh ||
      shelf.titles.omitted > 0;
    group.catalog = shelf.titles.items.map((title) => ({
      title,
      key: titleKey(title.name ?? ""),
    }));
    updateMatches(group);
    const retained = previous
      ? group.matches.findIndex((entry) => entry.title.id === previous.id)
      : -1;
    if (retained >= 0) indexes.set(group.kind, retained);
    // A result that left its row hands the focus back to the query; so does a Retry
    // that is no longer needed.
    if (zone === group.kind && retained < 0) zone = "field";
    else if (wasRetry && !failed()) zone = "field";
    render(indexes);
    if (restoreFocus) focusZone();
  }

  const screen: Screen = {
    element,
    show: focusZone,
    handleKey(key) {
      if (key === "up" || key === "down") {
        const list = stops();
        const next = list.indexOf(zone) + (key === "up" ? -1 : 1);
        if (next < 0 || next >= list.length) return false;
        zone = list[next];
        focusZone();
        return true;
      }
      const group = groups.find((item) => item.kind === zone);
      if ((key === "left" || key === "right") && group?.row) {
        const moved = group.row.move(key === "left" ? -1 : 1);
        if (moved) layout();
        return moved;
      }
      return false;
    },
    dispose() {
      for (const group of groups) group.loading?.abort();
      ambient.dispose();
    },
  };
  for (const group of groups) {
    const shelf = options.shelves[group.kind];
    if (shelf) replaceCatalog(group, shelf);
  }
  render(new Map());
  for (const group of groups)
    if (!options.shelves[group.kind]) void load(group, false);
  return screen;
}
