import type { Category, Ref } from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { Kind, Shelf } from "../store/library";
import { versionLabel, type App } from "./app";
import { daySeed, Hero, heroPicks, type HeroInfo, type HeroPick } from "./hero";
import type { Key } from "./keys";
import { brandTitle } from "./logo";
import { nameContent, splitName } from "./names";
import { Rail } from "./rail";
import { PosterRow } from "./row";
import { action, type Screen } from "./stack";
import { failureMessage, StatusView } from "./status";
import type { MissingArt, Title } from "./tile";

export type Section = Kind;

/** A row of the viewer's own titles, such as Reprendre or Favoris (M6). */
export interface PersonalRow {
  label: string;
  titles: { kind: Kind; title: Title }[];
}

/**
 * Where Home's entries lead. The screens are wired in by the caller; a missing
 * destination opens a short placeholder that names the entry.
 */
export interface HomeOptions {
  /**
   * Opens a section, on one of its categories for a row's "Tout voir", or on All with
   * the first poster focused when `category` is null.
   */
  openSection?: (app: App, section: Section, category?: Ref | null) => Screen;
  openAccount?: (app: App) => Screen;
  openLanguages?: (app: App) => Screen;
  /** Builds the detail screen of a title; without it OK on a poster does nothing. */
  open?: (kind: Kind, title: Title) => Screen;
  /** The viewer's own rows, shown first and only when they hold titles. */
  personal?: () => PersonalRow[];
  now?: () => number;
}

const KINDS: Kind[] = ["movies", "series"];
const SECTION_NAMES: Record<Kind, string> = {
  movies: "Films",
  series: "Séries",
};
const ALL_NAMES: Record<Kind, string> = {
  movies: "Tous les films",
  series: "Toutes les séries",
};
/** Titles shown in a category row before its "Tout voir" tile. */
const ROW_LIMIT = 30;
/** C4: lists older than this are reloaded when Home is shown again. */
const FRESH_MS = 24 * 3_600_000;

/** Vertical layout in px on the 1920 x 1080 screen (docs/DESIGN.md). */
const SCREEN_HEIGHT = 1080;
const LEAD_HEIGHT = 660;
const ROW_HEIGHT = 450;
const ROW_STRIDE = 480;
const NOTICE_HEIGHT = 160;
const NOTICE_STRIDE = 200;
/** Where a focused row below the first one settles, from the top of the screen. */
const ROW_ANCHOR = 96;
const BOTTOM_MARGIN = 40;
/** A line below the focus shows only when at least this much of it fits on screen. */
const PEEK_MIN = 200;
const PARALLAX = 0.38;
const PARALLAX_MAX = 96;

/** One vertical stop of Home: the hero (or a status in its place), a notice or a row. */
interface Line {
  key: string;
  element: HTMLElement;
  /** Visible height, and the space taken before the next line. */
  height: number;
  stride: number;
  focus(): void;
  move(step: -1 | 1): boolean;
  row?: PosterRow;
}

function categoryName(category: Category): string {
  return category.name ?? "Catégorie sans nom";
}

function plural(count: number, word: string): string {
  return `${count.toLocaleString("fr-FR")} ${word}${count > 1 ? "s" : ""}`;
}

/** "2 h 04" or "45 min"; null when the length is unknown. */
export function runtime(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 60)
    return null;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

interface CategoryRow {
  kind: Kind;
  category: Category | null;
  titles: Title[];
}

/** A shelf's non-empty categories in provider order, in one pass over its titles. */
function categoryRows(shelf: Shelf<Kind>): CategoryRow[] {
  const titles = shelf.titles.items as Title[];
  const categories = shelf.categories?.items ?? [];
  if (categories.length === 0)
    return titles.length > 0
      ? [{ kind: shelf.kind, category: null, titles }]
      : [];
  const members = new Map<Ref, Title[]>();
  for (const title of titles)
    for (const id of title.categoryIds) {
      const list = members.get(id);
      if (list) list.push(title);
      else members.set(id, [title]);
    }
  return categories.flatMap((category) => {
    const list = members.get(category.id);
    return list ? [{ kind: shelf.kind, category, titles: list }] : [];
  });
}

/**
 * Signed-in root (U1, R2): the left menu, the day's editorial hero and rows of posters by
 * category, movies and series alternating. The viewer's own rows (M6) come first when they
 * hold titles. Up and Down move between rows, Left and Right along a row or through the
 * hero; Left of a row's first poster opens the menu. Back returns to the hero, then to
 * the platform.
 */
export function home(app: App, options: HomeOptions = {}): Screen {
  const now = () => (options.now ?? Date.now)();
  const element = document.createElement("section");
  element.className = "screen home";

  const column = document.createElement("div");
  column.className = "home-column";

  const header = document.createElement("header");
  header.className = "home-header";
  const version = document.createElement("p");
  version.className = "caption home-version";
  version.textContent = versionLabel(app);
  header.append(brandTitle(), version);
  const lead = document.createElement("div");
  lead.className = "home-lead";

  const status = new StatusView();
  const notice = new StatusView();
  const noticeElement = document.createElement("div");
  noticeElement.className = "home-notice";
  noticeElement.append(notice.element);

  const missing: MissingArt = new Set();
  const hero = new Hero({
    open: (pick) => openTitle(pick.kind, pick.title),
    details,
    canAdvance: () => app.stack.isTop(screen),
  });

  const open = (next: Screen) => app.stack.push(next);
  const openSection = (kind: Kind, category?: Ref | null) =>
    open(
      options.openSection?.(app, kind, category) ??
        placeholder(app, SECTION_NAMES[kind]),
    );
  const rail = new Rail({
    place: "home",
    entries: ["home", "movies", "series", "account", "languages"],
    go(destination) {
      if (destination === "home") focusLine();
      else if (destination === "movies" || destination === "series")
        openSection(destination);
      else if (destination === "account")
        open(options.openAccount?.(app) ?? placeholder(app, "Compte"));
      else if (destination === "languages")
        open(options.openLanguages?.(app) ?? placeholder(app, "Langues"));
    },
  });

  element.append(hero.stage, column, rail.element);

  const shelves: Partial<Record<Kind, Shelf<Kind>>> = {};
  // A section that failed, or whose shelf arrived without some categories (`partial`).
  let failed: { kind: Kind; error: XtreamError; partial: boolean } | null =
    null;
  let lines: Line[] = [];
  let tops: number[] = [];
  let line = 0;
  let zone: "content" | "menu" = "content";
  let loading: AbortController | null = null;
  let started = false;
  // Set when another screen's request replaced Home's, so Home loads again when shown.
  let interrupted = false;
  // The local day of the hero's picks (see `daySeed`).
  let builtDay = 0;

  // Focus moved by other means (pointer, Tab) updates the remembered position.
  element.addEventListener("focusin", (event) => {
    const target = event.target as HTMLElement;
    if (rail.element.contains(target)) {
      zone = "menu";
      return;
    }
    const index = lines.findIndex((item) => item.element.contains(target));
    if (index < 0) return;
    zone = "content";
    const row = lines[index].row;
    const at = Number(target.dataset.index);
    // Redraw so the newly focused poster is not left faded or off its slot.
    if (row && target.dataset.index && row.index !== at) {
      row.index = at;
      row.focus();
    }
    if (index !== line) {
      line = index;
      layout();
    }
  });

  const screen: Screen = {
    element,
    show() {
      if (!started || (interrupted && !loading && !hasRows())) {
        started = true;
        interrupted = false;
        void load(false);
        // Back from a section opened from the menu during the first load lands on it.
        if (zone === "menu" && app.stack.isTop(screen)) rail.focus();
        return;
      }
      // A new local day brings that day's picks, from the lists already loaded.
      if (
        Object.keys(shelves).length > 0 &&
        (options.personal || daySeed(now()) !== builtDay)
      )
        build();
      if (zone === "menu") rail.focus();
      else focusLine();
      // Rows on screen stay, each in its place, while their lists load again.
      if (!loading && (interrupted || stale())) {
        const refresh = stale();
        interrupted = false;
        void load(refresh, true);
      }
    },
    handleKey,
    dispose() {
      loading?.abort();
      hero.dispose();
    },
  };

  function stale(): boolean {
    return Object.values(shelves).some((shelf) => {
      // An unknown (NaN) or future date counts as expired (C4).
      const age = now() - shelf.savedAt;
      return !(age >= 0 && age < FRESH_MS);
    });
  }

  function hasRows(): boolean {
    return lines.some((item) => item.row);
  }

  /**
   * Loads both sections. A quiet load (C4 revalidation) keeps what is on screen and only
   * replaces the lists that arrived.
   */
  async function load(refresh: boolean, quiet = false) {
    loading?.abort();
    const controller = new AbortController();
    loading = controller;
    if (!quiet) {
      status.set({
        kind: "loading",
        cancel: () => {
          controller.abort();
          loading = null;
          showStatus("Le chargement a été annulé.", () => void load(false));
        },
      });
      setLines([leadLine("status", status.element, () => status.focus())]);
      if (app.stack.isTop(screen) && zone === "content") focusLine();
    }
    // A refusal ends the session as soon as it arrives, stopping the other request.
    const requests = KINDS.map((kind) =>
      app
        .library()
        .load(kind, { signal: controller.signal, refresh })
        .catch((error: unknown) => {
          if (
            error instanceof XtreamError &&
            error.kind === "refused" &&
            !controller.signal.aborted &&
            app.stack.contains(screen)
          ) {
            controller.abort();
            loading = null;
            app.sessionRefused();
          }
          throw error;
        }),
    );
    const results = await Promise.allSettled(requests);
    if (controller.signal.aborted || !app.stack.contains(screen)) return;
    loading = null;
    const errors = results.map((result) =>
      result.status === "rejected"
        ? result.reason instanceof XtreamError
          ? result.reason
          : new XtreamError("invalid")
        : null,
    );
    if (errors.some((error) => error?.kind === "canceled")) {
      interrupted = true;
      if (app.stack.isTop(screen)) screen.show();
      return;
    }
    results.forEach((result) => {
      if (result.status === "fulfilled")
        shelves[result.value.kind] = result.value;
    });
    // A refresh that failed over a kept list, or categories left out of the one that
    // arrived, still earn the notice and Retry (C4).
    const problems = results.map((result, i) =>
      result.status === "fulfilled"
        ? (result.value.refreshError ?? result.value.categoryError ?? null)
        : errors[i],
    );
    const index = problems.findIndex((error) => error !== null);
    if (Object.keys(shelves).length === 0) {
      showStatus(failureMessage(problems[index]), () => void load(true));
      return;
    }
    const result = results[index];
    failed =
      index >= 0
        ? {
            kind: KINDS[index],
            error: problems[index]!,
            partial:
              result.status === "fulfilled" && !result.value.refreshError,
          }
        : null;
    build();
  }

  function showStatus(message: string, retry: () => void) {
    status.set({ kind: "error", message, retry, leave: retry });
    setLines([leadLine("status", status.element, () => status.focus())]);
    if (app.stack.isTop(screen) && zone === "content") focusLine();
  }

  /** Rebuilds the hero and the rows, keeping the focused row and title when they remain. */
  function build() {
    const previous = lines[line];
    const available = KINDS.flatMap((kind) => {
      const shelf = shelves[kind];
      return shelf ? [shelf] : [];
    });

    const next: Line[] = [];
    builtDay = daySeed(now());
    const picks = heroPicks(
      available.map((shelf) => ({
        kind: shelf.kind,
        titles: shelf.titles.items as Title[],
        category: (title) => firstCategory(shelf, title),
      })),
      builtDay,
    );
    if (picks.length > 0) {
      hero.setPicks(picks);
      next.push(
        leadLine(
          "hero",
          hero.element,
          () => hero.focus(),
          (step) => hero.move(step),
        ),
      );
    }

    if (failed) {
      // Retry keeps the rows and their places; only the notice shows the wait.
      const retry = () => {
        notice.set({
          kind: "loading",
          cancel: () => {
            loading?.abort();
            loading = null;
            build();
          },
        });
        notice.focus();
        void load(true, true);
      };
      notice.set({
        kind: "error",
        message: `${SECTION_NAMES[failed.kind]} : ${
          failed.partial
            ? "certaines catégories n’ont pas pu être chargées."
            : failureMessage(failed.error)
        }`,
        retry,
        leave: retry,
      });
      next.push({
        key: "notice",
        element: noticeElement,
        height: NOTICE_HEIGHT,
        stride: NOTICE_STRIDE,
        focus: () => notice.focus(),
        move: () => false,
      });
    }

    for (const personal of options.personal?.() ?? []) {
      if (personal.titles.length === 0) continue;
      const kinds = new Map(
        personal.titles.map((item) => [item.title, item.kind]),
      );
      next.push(
        rowLine(
          new PosterRow({
            key: `personal:${personal.label}`,
            heading: [document.createTextNode(personal.label)],
            titles: personal.titles.map((item) => item.title),
            identify: (title) => `${kinds.get(title)}:${title.id}`,
            open: (title) => openTitle(kinds.get(title)!, title),
            missing,
          }),
        ),
      );
    }

    const [movieRows, seriesRows] = KINDS.map((kind) => {
      const shelf = shelves[kind];
      return shelf ? categoryRows(shelf) : [];
    });
    for (let i = 0; i < Math.max(movieRows.length, seriesRows.length); i++)
      for (const item of [movieRows[i], seriesRows[i]])
        if (item) next.push(rowLine(categoryRow(item)));

    if (next.length === 0) {
      showStatus(
        "Aucun titre sur ce compte pour le moment.",
        () => void load(true),
      );
      return;
    }

    let index = next.findIndex((item) => item.key === previous?.key);
    // Every row that survives keeps its own place, not only the focused one.
    const before = new Map(
      lines.flatMap((item) =>
        item.row ? [[item.key, item.row] as const] : [],
      ),
    );
    for (const item of next) {
      const old = before.get(item.key);
      if (item.row && old) item.row.restore(old);
    }
    if (index < 0) index = Math.min(line, next.length - 1);
    setLines(next, index);
    if (app.stack.isTop(screen) && zone === "content") focusLine();
  }

  function categoryRow(item: CategoryRow): PosterRow {
    return new PosterRow({
      key: `${item.kind}:${item.category?.id ?? "all"}`,
      heading: item.category
        ? nameContent(categoryName(item.category))
        : [document.createTextNode(ALL_NAMES[item.kind])],
      caption: item.category ? SECTION_NAMES[item.kind] : undefined,
      titles: item.titles.slice(0, ROW_LIMIT),
      open: (title) => openTitle(item.kind, title),
      more: {
        total: item.titles.length,
        open: () => openSection(item.kind, item.category?.id ?? null),
      },
      missing,
    });
  }

  function firstCategory(shelf: Shelf<Kind>, title: Title): string | null {
    for (const id of title.categoryIds) {
      const category = shelf.categories?.items.find((item) => item.id === id);
      if (category?.name) return splitName(category.name).title;
    }
    return null;
  }

  function leadLine(
    key: string,
    body: HTMLElement,
    focus: () => void,
    move: (step: -1 | 1) => boolean = () => false,
  ): Line {
    lead.replaceChildren(header, body);
    return {
      key,
      element: lead,
      height: LEAD_HEIGHT,
      stride: LEAD_HEIGHT,
      focus,
      move,
    };
  }

  function rowLine(row: PosterRow): Line {
    return {
      key: row.key,
      element: row.element,
      height: ROW_HEIGHT,
      stride: ROW_STRIDE,
      focus: () => row.focus(),
      move: (step) => row.move(step),
      row,
    };
  }

  function setLines(next: Line[], focused = 0) {
    lines = next;
    tops = [];
    let top = 0;
    for (const item of lines) {
      item.element.style.top = `${top}px`;
      tops.push(top);
      top += item.stride;
    }
    column.replaceChildren(...lines.map((item) => item.element));
    line = Math.max(0, Math.min(focused, lines.length - 1));
    layout();
  }

  /**
   * Scrolls the column for the focused line: the hero and the first row share the first
   * screen; a later row settles near the top while the lines above it fade out and the
   * artwork dims and drifts up (parallax). Only transform and opacity change.
   */
  function layout() {
    let scroll = 0;
    if (line === 1)
      scroll = Math.max(
        0,
        tops[1] + lines[1].height - (SCREEN_HEIGHT - BOTTOM_MARGIN),
      );
    else if (line >= 2) scroll = tops[line] - ROW_ANCHOR;
    column.style.transform = `translateY(${-scroll}px)`;
    hero.stage.style.transform = `translateY(${-Math.min(scroll * PARALLAX, PARALLAX_MAX)}px)`;
    element.classList.toggle("is-lifted", scroll > 0);
    element.classList.toggle("is-scrolled", line >= 2);
    lines.forEach((item, index) => {
      // Lines above a lower focused row fade out, and so do lines starting too low to show
      // more than a sliver, so no row is ever cut through its text by the screen edge.
      const top = tops[index] - scroll;
      item.element.classList.toggle("is-above", line >= 2 && index < line);
      item.element.classList.toggle(
        "is-below",
        index > line && top > SCREEN_HEIGHT - PEEK_MIN,
      );
      item.row?.mount(index >= line - 1 && index <= line + 2);
    });
  }

  function focusLine() {
    zone = "content";
    lines[line]?.focus();
  }

  function focusAt(index: number) {
    line = index;
    layout();
    focusLine();
  }

  function openTitle(kind: Kind, title: Title) {
    if (options.open) open(options.open(kind, title));
  }

  async function details(
    pick: HeroPick,
    signal: AbortSignal,
  ): Promise<HeroInfo | null> {
    try {
      if (pick.kind === "movies") {
        const movie = await app.library().movieDetails(pick.title.id, signal);
        // Details that do not name the requested title may describe another one.
        if (!movie.identityConfirmed) return null;
        return {
          backdrop: movie.backdrop,
          plot: movie.plot,
          facts: [movie.year, runtime(movie.durationSeconds)].filter(
            (fact): fact is string => fact !== null,
          ),
        };
      }
      const series = await app.library().seriesDetails(pick.title.id, signal);
      return {
        backdrop: series.backdrop,
        plot: series.plot,
        facts:
          series.seasons.length > 0
            ? [plural(series.seasons.length, "saison")]
            : [],
      };
    } catch (error) {
      if (
        error instanceof XtreamError &&
        error.kind === "refused" &&
        app.stack.contains(screen)
      )
        app.sessionRefused();
      return null;
    }
  }

  function handleKey(key: Key): boolean {
    if (zone === "menu") {
      if (key === "up" || key === "down")
        return rail.move(key === "up" ? -1 : 1);
      // Right or Back closes the menu (one layer per Back); Home's own Back climbs next.
      if (key === "right" || key === "back") {
        focusLine();
        return true;
      }
      return false;
    }
    const current = lines[line];
    switch (key) {
      case "left":
        if (current?.move(-1)) return true;
        rail.focusCurrent();
        return true;
      case "right":
        return current?.move(1) ?? false;
      case "up":
        if (line === 0) return false;
        focusAt(line - 1);
        return true;
      case "down":
        if (line >= lines.length - 1) return false;
        focusAt(line + 1);
        return true;
      case "back":
        // Back climbs to the hero first; on the hero it belongs to the platform.
        if (line === 0) return false;
        focusAt(0);
        return true;
      default:
        return false;
    }
  }

  return screen;
}

/** Stand-in for an entry whose screen is not wired yet. */
function placeholder(app: App, label: string): Screen {
  const element = document.createElement("section");
  element.className = "screen home-placeholder";
  const heading = document.createElement("h1");
  heading.textContent = label;
  const note = document.createElement("p");
  note.textContent = "Cette rubrique arrive avec la prochaine version.";
  const back = action("Retour", () => app.stack.dismiss(screen));
  element.append(heading, note, back);
  const screen: Screen = {
    element,
    show: () => back.focus(),
    handleKey: () => false,
  };
  return screen;
}
