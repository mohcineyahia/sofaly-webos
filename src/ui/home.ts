import { messages } from "./i18n";
import type { Category, Ref } from "../api/catalog";
import { XtreamError } from "../api/errors";
import { isNewer } from "../api/releases";
import type { Kind, Shelf } from "../store/library";
import { PERSONAL_CHANGED, versionLabel, type App } from "./app";
import type { Key } from "./keys";
import { brandTitle } from "./logo";
import { nameContent } from "./names";
import { Rail } from "./rail";
import { PosterRow } from "./row";
import { search } from "./search";
import { action, type Screen } from "./stack";
import { failureMessage, StatusView } from "./status";
import type { MissingArt, Title } from "./tile";

export type Section = Kind;

/** A row of the viewer's own titles, such as Reprendre or Favoris (M6). */
export interface PersonalRow {
  label: string;
  titles: {
    kind: Kind;
    title: Title;
    key?: string;
    note?: string;
    /** Watched share of the title's saved point, drawn on its poster. */
    progress?: number;
    open?: () => Screen;
  }[];
  notice?: string;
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
  /** The viewer's History and Favorites screens (M6); without them the entries are absent. */
  openHistory?: (app: App) => Screen;
  openFavorites?: (app: App) => Screen;
  /** The Diagnostic screen (M7); without it the entry is absent. */
  openDiagnostic?: (app: App) => Screen;
  /** Builds the detail screen of a title; without it OK on a poster does nothing. */
  open?: (kind: Kind, title: Title) => Screen;
  /** The viewer's own rows, shown first and only when they hold titles. */
  personal?: (
    shelves: Readonly<Partial<Record<Kind, Shelf<Kind>>>>,
  ) => PersonalRow[];
  now?: () => number;
}

const KINDS: Kind[] = ["movies", "series"];
const text = messages(
  {
    sections: { movies: "Films", series: "Séries" } as Record<Kind, string>,
    all: {
      movies: "Tous les films",
      series: "Toutes les séries",
    } as Record<Kind, string>,
    unnamedCategory: "Catégorie sans nom",
    account: "Compte",
    languages: "Langues",
    canceled: "Le chargement a été annulé.",
    failed: (section: string, problem: string) => `${section} : ${problem}`,
    someCategories: "certaines catégories n’ont pas pu être chargées.",
    emptyPersonal: (label: string) => `Aucun titre dans ${label}.`,
    emptyAccount: "Aucun titre sur ce compte pour le moment.",
    upcoming: "Cette rubrique arrive avec la prochaine version.",
    back: "Retour",
    update: (version: string) => `${version} disponible, voir Diagnostic`,
  },
  {
    sections: { movies: "Films", series: "Series" },
    all: { movies: "All films", series: "All series" },
    unnamedCategory: "Unnamed category",
    account: "Account",
    languages: "Languages",
    canceled: "Loading was canceled.",
    failed: (section: string, problem: string) => `${section}: ${problem}`,
    someCategories: "some categories could not be loaded.",
    emptyPersonal: (label: string) => `No title in ${label}.`,
    emptyAccount: "No title on this account yet.",
    upcoming: "This section comes with the next version.",
    back: "Back",
    update: (version: string) => `${version} available, see Diagnostics`,
  },
);
/** Titles shown in a category row before its "Tout voir" tile. */
const ROW_LIMIT = 30;
/** C4: lists older than this are reloaded when Home is shown again. */
const FRESH_MS = 24 * 3_600_000;

/** Vertical layout in px on the 1920 x 1080 screen (docs/DESIGN.md). */
const SCREEN_HEIGHT = 1080;
/** Where the first line starts, below the brand; the focused line always settles here. */
const TOP = 128;
const STATUS_HEIGHT = 400;
const ROW_HEIGHT = 450;
const ROW_STRIDE = 480;
const ROW_NOTE_EXTRA = 40;
const NOTICE_HEIGHT = 160;
const NOTICE_STRIDE = 200;
/** A line below the focus shows only when at least this much of it fits on screen. */
const PEEK_MIN = 200;
/** The column's slide in ms (tokens: --duration-slide). */
const SLIDE_MS = 600;

/** One vertical stop of Home: a status, a notice or a row. */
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
  return category.name ?? text().unnamedCategory;
}

function personalNotice(text: string, key: string, leave?: () => void): Line {
  const status = new StatusView();
  const element = document.createElement("div");
  element.className = "home-notice";
  element.append(status.element);
  status.set(
    leave
      ? { kind: "error", message: text, leave }
      : { kind: "notice", message: text },
  );
  return {
    key,
    element,
    height: NOTICE_HEIGHT,
    stride: NOTICE_STRIDE,
    focus: () => status.focus(),
    move: () => false,
  };
}

interface CategoryRow {
  kind: Kind;
  category: Category | null;
  titles: Title[];
}

/**
 * A shelf's non-empty categories in provider order, in one pass over its titles. Without
 * categories, or when none of them holds a title, one row offers all the titles.
 */
function categoryRows(shelf: Shelf<Kind>): CategoryRow[] {
  const titles = shelf.titles.items as Title[];
  const members = new Map<Ref, Title[]>();
  for (const title of titles)
    for (const id of title.categoryIds) {
      const list = members.get(id);
      if (list) list.push(title);
      else members.set(id, [title]);
    }
  const rows = (shelf.categories?.items ?? []).flatMap((category) => {
    const list = members.get(category.id);
    return list ? [{ kind: shelf.kind, category, titles: list }] : [];
  });
  if (rows.length > 0 || titles.length === 0) return rows;
  return [{ kind: shelf.kind, category: null, titles }];
}

/**
 * Signed-in root (U1, R2): the left menu and rows of posters by category, movies and
 * series alternating. The viewer's own rows (M6) come first when they hold titles. Up and
 * Down move between rows, Left and Right along a row; Left of a row's first poster opens
 * the menu. Back returns to the first row, then to the platform.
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
  // A newer release adds a quiet line beside the version; the Diagnostic screen shows the
  // PC command. Offline or failed checks add nothing. Each show reads the session's latest
  // result, so a check repeated from Diagnostic updates the line without a new request.
  let releaseRead = 0;
  const showRelease = () => {
    const read = ++releaseRead;
    void app.latestRelease?.().then((release) => {
      // Only the latest read may write, so an older request settling late cannot undo it.
      if (read !== releaseRead) return;
      version.textContent =
        release && isNewer(release.version, app.version)
          ? `${versionLabel(app)} · ${text().update(release.version)}`
          : versionLabel(app);
    });
  };
  const historyNotice = document.createElement("p");
  historyNotice.className = "caption";
  historyNotice.hidden = true;
  historyNotice.setAttribute("role", "status");
  header.append(brandTitle(), historyNotice, version);

  const status = new StatusView();
  const statusElement = document.createElement("div");
  statusElement.className = "home-status";
  statusElement.append(status.element);
  const notice = new StatusView();
  const noticeElement = document.createElement("div");
  noticeElement.className = "home-notice";
  noticeElement.append(notice.element);

  const missing: MissingArt = new Set();

  const open = (next: Screen) => app.stack.push(next);
  const openSection = (kind: Kind, category?: Ref | null) =>
    open(
      options.openSection?.(app, kind, category) ??
        placeholder(app, text().sections[kind]),
    );
  const rail = new Rail({
    place: "home",
    entries: [
      ...(options.open ? (["search"] as const) : []),
      "home",
      "movies",
      "series",
      ...(options.openHistory ? (["history"] as const) : []),
      ...(options.openFavorites ? (["favorites"] as const) : []),
      "account",
      "languages",
      ...(options.openDiagnostic ? (["diagnostic"] as const) : []),
    ],
    go(destination) {
      if (destination === "search") openSearch();
      else if (destination === "home") focusLine();
      else if (destination === "movies" || destination === "series")
        openSection(destination);
      else if (destination === "history" && options.openHistory)
        open(options.openHistory(app));
      else if (destination === "favorites" && options.openFavorites)
        open(options.openFavorites(app));
      else if (destination === "account")
        open(options.openAccount?.(app) ?? placeholder(app, text().account));
      else if (destination === "languages")
        open(
          options.openLanguages?.(app) ?? placeholder(app, text().languages),
        );
      else if (destination === "diagnostic" && options.openDiagnostic)
        open(options.openDiagnostic(app));
    },
  });

  element.append(column, rail.element);

  const shelves: Partial<Record<Kind, Shelf<Kind>>> = {};
  // The error of each list whose last read was rejected, until a read succeeds.
  const rejected: Partial<Record<Kind, XtreamError>> = {};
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
  let settling: ReturnType<typeof setTimeout> | undefined;
  // Set when Search read a list for Home, so Home redraws its rows when shown again.
  let reloaded = false;
  let returningFromEmpty = false;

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

  const onPersonalChanged = () => {
    if (!options.personal || !app.stack.isTop(screen)) return;
    if (Object.keys(shelves).length === 0) return;
    build();
    if (zone === "menu") rail.focus();
    else focusLine();
  };
  element.ownerDocument.addEventListener(PERSONAL_CHANGED, onPersonalChanged);

  const screen: Screen = {
    element,
    show() {
      showRelease();
      if (!started || (interrupted && !loading && !hasRows())) {
        started = true;
        interrupted = false;
        void load(false);
        // Back from a section opened from the menu during the first load lands on it.
        if (zone === "menu" && app.stack.isTop(screen)) rail.focus();
        return;
      }
      // The viewer's own rows may have changed meanwhile; the lists are already loaded.
      if (Object.keys(shelves).length > 0 && (options.personal || reloaded))
        build();
      reloaded = false;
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
      clearTimeout(settling);
      element.ownerDocument.removeEventListener(
        PERSONAL_CHANGED,
        onPersonalChanged,
      );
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
          showStatus(text().canceled, () => void load(false));
        },
      });
      setLines([statusLine()]);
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
    results.forEach((result, i) => {
      if (result.status === "fulfilled") {
        shelves[result.value.kind] = result.value;
        delete rejected[KINDS[i]];
      } else rejected[KINDS[i]] = errors[i]!;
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
    setLines([statusLine()]);
    if (app.stack.isTop(screen) && zone === "content") focusLine();
  }

  /** Rebuilds the rows, keeping the focused row and title when they remain. */
  function build() {
    const previous = lines[line];
    const next: Line[] = [];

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
        message: text().failed(
          text().sections[failed.kind],
          failed.partial ? text().someCategories : failureMessage(failed.error),
        ),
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

    const personalRows = options.personal?.(shelves) ?? [];
    const notices = personalRows
      .filter((row) => row.titles.length === 0 && row.notice)
      .map((row) => row.notice);
    historyNotice.textContent = notices.join(" · ");
    historyNotice.hidden = notices.length === 0;

    for (const personal of personalRows) {
      const key = `personal:${personal.label}`;
      if (
        personal.titles.length === 0 &&
        previous?.key === key &&
        !returningFromEmpty
      ) {
        next.push(
          personalNotice(
            personal.notice ?? text().emptyPersonal(personal.label),
            key,
            () => {
              returningFromEmpty = true;
              build();
              returningFromEmpty = false;
            },
          ),
        );
      }
      if (personal.titles.length === 0) continue;
      // A series can have several exact episodes in the same row.
      const entries = new Map(
        personal.titles.map((item) => [{ ...item.title }, item] as const),
      );
      next.push(
        rowLine(
          new PosterRow({
            key,
            heading: [document.createTextNode(personal.label)],
            caption: personal.notice,
            titles: [...entries.keys()],
            identify: (title) => {
              const item = entries.get(title);
              return item?.key ?? `${item?.kind}:${title.id}`;
            },
            note: (title) => entries.get(title)?.note,
            progress: (title) => entries.get(title)?.progress,
            open: (title) => {
              const item = entries.get(title);
              if (item?.open) open(item.open());
              else if (item) openTitle(item.kind, item.title);
            },
            missing,
          }),
          personal.titles.some(({ note }) => note) ? ROW_NOTE_EXTRA : 0,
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
      showStatus(text().emptyAccount, () => void load(true));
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
        : [document.createTextNode(text().all[item.kind])],
      caption: item.category ? text().sections[item.kind] : undefined,
      titles: item.titles.slice(0, ROW_LIMIT),
      open: (title) => openTitle(item.kind, title),
      more: {
        total: item.titles.length,
        open: () => openSection(item.kind, item.category?.id ?? null),
      },
      missing,
    });
  }

  function statusLine(): Line {
    return {
      key: "status",
      element: statusElement,
      height: STATUS_HEIGHT,
      stride: STATUS_HEIGHT,
      focus: () => status.focus(),
      move: () => false,
    };
  }

  function rowLine(row: PosterRow, extra = 0): Line {
    return {
      key: row.key,
      element: row.element,
      height: ROW_HEIGHT + extra,
      stride: ROW_STRIDE + extra,
      focus: () => row.focus(),
      move: (step) => row.move(step),
      row,
    };
  }

  function setLines(next: Line[], focused = 0) {
    lines = next;
    tops = [];
    let top = TOP;
    for (const item of lines) {
      item.element.style.top = `${top}px`;
      tops.push(top);
      top += item.stride;
    }
    column.replaceChildren(header, ...lines.map((item) => item.element));
    line = Math.max(0, Math.min(focused, lines.length - 1));
    layout();
  }

  /**
   * Slides the column so the focused line settles where the first one starts, as a row's
   * track keeps its focused poster at the content edge; the brand slides away above it.
   * Lines above the focus fade out, and so do lines starting too low to show more than a
   * sliver, so no row is ever cut through its text by the screen edge. Only transform and
   * opacity change.
   */
  function layout() {
    const scroll = tops[line] - TOP;
    column.style.transform = `translateY(${-scroll}px)`;
    lines.forEach((item, index) => {
      const top = tops[index] - scroll;
      item.element.classList.toggle("is-above", index < line);
      item.element.classList.toggle(
        "is-below",
        index > line && top > SCREEN_HEIGHT - PEEK_MIN,
      );
      // A press only builds the rows on screen; far rows let their tiles go.
      if (index === line || index === line + 1) item.row?.mount(true);
      else if (index < line - 2 || index > line + 3) item.row?.mount(false);
    });
    // Once the slide is over, the rows one step away get their tiles for the next press.
    clearTimeout(settling);
    settling = setTimeout(
      () =>
        lines.forEach((item, index) =>
          item.row?.mount(index >= line - 1 && index <= line + 2),
        ),
      SLIDE_MS,
    );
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

  /** Searches both catalogs, from the lists already on screen when they are loaded. */
  function openSearch() {
    const openDetail = options.open;
    if (!openDetail) return;
    open(
      search(app, {
        kinds: KINDS,
        shelves: { ...shelves },
        open: (kind, title) => openDetail(kind, title),
        onReload: adopt,
      }),
    );
  }

  /** Takes a list that Search read: its rows, and its failure notice or the end of it. */
  function adopt(shelf: Shelf<Kind>) {
    shelves[shelf.kind] = shelf;
    delete rejected[shelf.kind];
    // The notice goes to a list that could not be read first, then to a partial one.
    const missing = KINDS.find((kind) => rejected[kind]);
    const partial = KINDS.map((kind) => shelves[kind]).find(
      (item) => item && (item.refreshError ?? item.categoryError),
    );
    failed = missing
      ? { kind: missing, error: rejected[missing]!, partial: false }
      : partial
        ? {
            kind: partial.kind,
            error: (partial.refreshError ?? partial.categoryError)!,
            partial: !partial.refreshError,
          }
        : null;
    reloaded = true;
  }

  function openTitle(kind: Kind, title: Title) {
    if (options.open) open(options.open(kind, title));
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
        // Back climbs to the first row first; there it belongs to the platform.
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
  note.textContent = text().upcoming;
  const back = action(text().back, () => app.stack.dismiss(screen));
  element.append(heading, note, back);
  const screen: Screen = {
    element,
    show: () => back.focus(),
    handleKey: () => false,
  };
  return screen;
}
