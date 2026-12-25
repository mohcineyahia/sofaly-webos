import { XtreamError } from "../api/errors";
import { readFavorites } from "../store/favorites";
import type { Kind, Shelf } from "../store/library";
import {
  clearWatchHistory,
  forgetWatchTitle,
  readWatchHistory,
  watchProgress,
  type HistoryTitle,
} from "../store/watch-history";
import { lossWarning } from "./account";
import type { App } from "./app";
import { favoritesLabel } from "./favorites";
import { counted, messages } from "./i18n";
import { PosterRow } from "./row";
import { action, FocusList, followFocus, type Screen } from "./stack";
import { failureMessage, StatusView } from "./status";
import { titleName, type MissingArt, type Title } from "./tile";

const KINDS: Kind[] = ["movies", "series"];

const text = messages(
  {
    sections: { movies: "Films", series: "Séries" } as Record<Kind, string>,
    history: "Historique",
    historyHint: "OK sur un titre : ouvrir sa fiche ou le retirer.",
    historyEmpty: "Aucun titre dans l’historique.",
    favoritesEmpty: "Aucun titre dans les favoris.",
    note: (season: number, episode: number | null) =>
      `Saison ${season} · ${episode === null ? "Épisode" : `Ép. ${episode}`}`,
    unavailable: "titre indisponible",
    unavailables: "titres indisponibles",
    open: "Ouvrir la fiche",
    remove: "Retirer de l’historique",
    removeTitle: "Retirer de l’historique ?",
    removeMessage: (name: string) =>
      `${name} quitte l’historique et Continuer à regarder, et sa position de reprise est effacée. Les favoris ne changent pas.`,
    removeConfirm: "Retirer",
    clear: "Tout effacer",
    clearTitle: "Effacer tout l’historique ?",
    clearMessage:
      "Tous les titres quittent l’historique et Continuer à regarder, et leurs positions de reprise sont effacées. Les favoris ne changent pas.",
    failed: "Impossible de modifier l’historique.",
    loading: "Chargement du catalogue…",
  },
  {
    sections: { movies: "Films", series: "Series" },
    history: "History",
    historyHint: "OK on a title: open its details or remove it.",
    historyEmpty: "No title in History.",
    favoritesEmpty: "No title in Favorites.",
    note: (season: number, episode: number | null) =>
      `Season ${season} · ${episode === null ? "Episode" : `Ep. ${episode}`}`,
    unavailable: "title unavailable",
    unavailables: "titles unavailable",
    open: "Open details",
    remove: "Remove from History",
    removeTitle: "Remove from History?",
    removeMessage: (name: string) =>
      `${name} leaves History and Continue watching, and its resume point is cleared. Favorites do not change.`,
    removeConfirm: "Remove",
    clear: "Clear all",
    clearTitle: "Clear all of History?",
    clearMessage:
      "Every title leaves History and Continue watching, and its resume point is cleared. Favorites do not change.",
    failed: "History could not be changed.",
    loading: "Loading the catalog…",
  },
);

export function historyLabel() {
  return text().history;
}

type Shelves = Readonly<Partial<Record<Kind, Shelf<Kind>>>>;

interface Item {
  kind: Kind;
  key: string;
  title: Title;
  note?: string;
  progress?: number;
  forget?: HistoryTitle;
}

interface Content {
  items: Item[];
  unavailable: number;
}

function catalogs(shelves: Shelves) {
  return {
    movies: new Map(
      shelves.movies?.titles.items.map((item) => [item.id, item]),
    ),
    series: new Map(
      shelves.series?.titles.items.map((item) => [item.id, item]),
    ),
  } as Record<Kind, Map<string, Title>>;
}

/** History (M6): each movie, and each series once at its latest episode, newest first. */
function historyContent(app: App, shelves: Shelves): Content {
  const items: Item[] = [];
  let unavailable = 0;
  if (!app.account) return { items, unavailable };
  const titles = catalogs(shelves);
  const seen = new Set<string>();
  for (const entry of readWatchHistory(app.storage, app.account.scope)
    .entries) {
    if (entry.kind === "episode") {
      if (seen.has(entry.seriesId)) continue;
      seen.add(entry.seriesId);
    }
    const kind: Kind = entry.kind === "movie" ? "movies" : "series";
    const id = entry.kind === "movie" ? entry.id : entry.seriesId;
    const title = titles[kind].get(id);
    if (!title) {
      unavailable++;
      continue;
    }
    items.push({
      kind,
      key: `${kind}:${id}`,
      title,
      note:
        entry.kind === "episode"
          ? text().note(entry.season, entry.episode)
          : undefined,
      progress: watchProgress(entry),
      forget:
        entry.kind === "movie"
          ? { kind: "movie", id }
          : { kind: "series", seriesId: id },
    });
  }
  return { items, unavailable };
}

/** Favorites (M6): every saved title, newest first. */
function favoritesContent(app: App, shelves: Shelves): Content {
  const items: Item[] = [];
  let unavailable = 0;
  if (!app.account) return { items, unavailable };
  const titles = catalogs(shelves);
  for (const { kind, id } of readFavorites(app.storage, app.account.scope)) {
    const title = titles[kind].get(id);
    if (title) items.push({ kind, key: `${kind}:${id}`, title });
    else unavailable++;
  }
  return { items, unavailable };
}

/** A short menu over a History title: open its details, or remove it. */
function titleMenu(
  app: App,
  heading: string,
  choices: { label: string; run: () => void }[],
): Screen {
  const layer = document.createElement("section");
  layer.className = "dialog-layer";
  const dialog = document.createElement("div");
  dialog.className = "dialog";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "title-menu-heading");
  const title = document.createElement("h2");
  title.id = "title-menu-heading";
  title.textContent = heading;
  const actions = document.createElement("div");
  actions.className = "dialog-actions";
  const buttons = choices.map(({ label, run }) =>
    action(label, () => {
      if (app.stack.dismiss(screen)) run();
    }),
  );
  actions.append(...buttons);
  dialog.append(title, actions);
  layer.append(dialog);
  const list = new FocusList(buttons);
  followFocus(actions, () => list);
  const screen: Screen = {
    element: layer,
    overlay: true,
    show: () => list.focus(),
    handleKey(key) {
      if (key === "left" || key === "right")
        return list.move(key === "left" ? -1 : 1);
      return false;
    },
  };
  return screen;
}

interface Line {
  key: string;
  element: HTMLElement;
  focus(): void;
  move(step: -1 | 1): boolean;
  row?: PosterRow;
}

interface PersonalOptions {
  heading: string;
  empty: string;
  hint?: string;
  read(app: App, shelves: Shelves): Content;
  /** The title's detail screen. */
  open(kind: Kind, title: Title): Screen;
  /** History only: a menu on OK, and Clear all below the rows. */
  editable?: boolean;
}

/**
 * The viewer's own titles on one screen: Films, then Séries, each a row of posters.
 * Up and Down move between rows, Left and Right along one; Back closes the screen.
 */
function personalScreen(app: App, options: PersonalOptions): Screen {
  const active = app.account;
  const element = document.createElement("section");
  element.className = "screen personal";
  const column = document.createElement("div");
  column.className = "personal-column";
  const header = document.createElement("header");
  header.className = "personal-header";
  const heading = document.createElement("h1");
  heading.textContent = options.heading;
  const caption = document.createElement("p");
  caption.className = "caption";
  caption.setAttribute("role", "status");
  header.append(heading, caption);
  const lineBox = document.createElement("div");
  lineBox.className = "personal-lines";
  column.append(header, lineBox);
  // A failed change shows here, at the screen's foot, whichever line has the focus.
  const alert = document.createElement("p");
  alert.className = "personal-alert";
  alert.setAttribute("role", "alert");
  alert.hidden = true;
  element.append(column, alert);

  const status = new StatusView();
  const statusElement = document.createElement("div");
  statusElement.className = "personal-status";
  statusElement.append(status.element);
  const notice = new StatusView();
  const noticeElement = document.createElement("div");
  noticeElement.className = "personal-status";
  noticeElement.append(notice.element);

  const missing: MissingArt = new Set();
  const shelves: Partial<Record<Kind, Shelf<Kind>>> = {};
  let problem: string | undefined;
  let lines: Line[] = [];
  let line = 0;
  let started = false;
  let loading: AbortController | undefined;
  const leave = () => app.stack.dismiss(screen);

  // Focus moved by other means (pointer, Tab) updates the remembered row and poster.
  element.addEventListener("focusin", (event) => {
    const target = event.target as HTMLElement;
    const index = lines.findIndex((item) => item.element.contains(target));
    if (index < 0) return;
    const row = lines[index].row;
    const at = Number(target.dataset.index);
    if (row && target.dataset.index && row.index !== at) {
      row.index = at;
      row.focus();
    }
    if (index !== line) {
      line = index;
      layout();
    }
  });

  function statusLine(): Line {
    return {
      key: "status",
      element: statusElement,
      focus: () => status.focus(),
      move: () => false,
    };
  }

  function setLines(next: Line[]) {
    lines = next;
    line = Math.max(0, Math.min(line, lines.length - 1));
    lineBox.replaceChildren(...lines.map((item) => item.element));
    layout();
  }

  /** The focused line settles where the first one starts; lines above fade out. */
  function layout() {
    const first = lines[0]?.element.offsetTop ?? 0;
    const top = (lines[line]?.element.offsetTop ?? 0) - first;
    column.style.transform = top ? `translateY(${-top}px)` : "";
    lines.forEach((item, index) => {
      item.element.classList.toggle("is-above", index < line);
    });
    header.classList.toggle("is-above", line > 0);
  }

  function focusLine() {
    if (!app.stack.isTop(screen)) return;
    layout();
    lines[line]?.focus();
  }

  function updateCaption(unavailable: number) {
    caption.textContent = [
      options.hint && lines.some((item) => item.row) ? options.hint : "",
      unavailable
        ? counted(unavailable, text().unavailable, text().unavailables)
        : "",
    ]
      .filter(Boolean)
      .join(" ");
  }

  /** Reads both lists; a retry keeps the rows on screen and waits in the notice. */
  async function load(retrying = false) {
    loading?.abort();
    const request = new AbortController();
    loading = request;
    if (retrying) {
      notice.set({
        kind: "loading",
        cancel: () => {
          request.abort();
          loading = undefined;
          build();
          focusLine();
        },
      });
      notice.focus();
    } else {
      status.set({ kind: "loading", message: text().loading, cancel: leave });
      setLines([statusLine()]);
      focusLine();
    }
    const results = await Promise.allSettled(
      KINDS.map((kind) => app.library().load(kind, { signal: request.signal })),
    );
    if (request.signal.aborted || app.account !== active) return;
    loading = undefined;
    problem = undefined;
    for (const result of results) {
      if (result.status === "fulfilled")
        shelves[result.value.kind] = result.value;
      else if (
        result.reason instanceof XtreamError &&
        result.reason.kind === "refused"
      ) {
        app.sessionRefused();
        return;
      } else problem = failureMessage(result.reason);
    }
    build();
    focusLine();
  }

  /** Rebuilds the rows, keeping the focused row and title when they remain. */
  function build() {
    const previous = lines[line];
    const rows = new Map(
      lines.flatMap((item) =>
        item.row ? [[item.key, item.row] as const] : [],
      ),
    );
    const content = options.read(app, shelves);
    const next: Line[] = [];
    if (problem) {
      // A list failed: its titles count as unavailable until Retry reads it again.
      // Without any list, Return closes the screen; Clear all still works offline.
      const retry = () => void load(true);
      notice.set({
        kind: "error",
        message: problem,
        retry,
        leave: Object.keys(shelves).length > 0 ? retry : leave,
      });
      next.push({
        key: "notice",
        element: noticeElement,
        focus: () => notice.focus(),
        move: () => false,
      });
    }
    for (const kind of KINDS) {
      const items = content.items.filter((item) => item.kind === kind);
      if (items.length === 0) continue;
      // Copies keep each tile's identity distinct from the catalog object.
      const byTitle = new Map(
        items.map((item) => [{ ...item.title }, item] as const),
      );
      const row = new PosterRow({
        key: kind,
        heading: [document.createTextNode(text().sections[kind])],
        titles: [...byTitle.keys()],
        identify: (title) => byTitle.get(title)?.key ?? title.id,
        note: (title) => byTitle.get(title)?.note,
        progress: (title) => byTitle.get(title)?.progress,
        open: (title) => {
          const item = byTitle.get(title);
          if (item) choose(item);
        },
        missing,
      });
      if (items.some((item) => item.note))
        row.element.classList.add("has-notes");
      const before = rows.get(kind);
      if (before) row.restore(before);
      // At most two rows: both stay mounted, so the one below shows its posters.
      row.mount(true);
      next.push({
        key: kind,
        element: row.element,
        focus: () => row.focus(),
        move: (step) => row.move(step),
        row,
      });
    }
    // Titles missing from the catalog are still stored: Clear all can erase them too.
    if (
      options.editable &&
      (next.some((item) => item.row) || content.unavailable > 0)
    ) {
      const footer = document.createElement("div");
      footer.className = "personal-footer";
      const clear = action(text().clear, clearAll);
      footer.append(clear);
      next.push({
        key: "clear",
        element: footer,
        focus: () => clear.focus(),
        move: () => false,
      });
    }
    if (!problem && !next.some((item) => item.row || item.key === "clear")) {
      status.set({ kind: "error", message: options.empty, leave });
      next.push(statusLine());
    }
    const kept = next.findIndex((item) => item.key === previous?.key);
    // A row that emptied hands the focus to the nearest row left, not to Clear all.
    const rowLines = next.flatMap((item, index) => (item.row ? [index] : []));
    const nearest =
      rowLines.filter((index) => index <= line).pop() ?? rowLines[0];
    line =
      kept >= 0
        ? kept
        : previous?.row && nearest !== undefined
          ? nearest
          : Math.min(line, next.length - 1);
    setLines(next);
    updateCaption(content.unavailable);
  }

  function refresh(saved: boolean) {
    alert.textContent = saved ? "" : text().failed;
    alert.hidden = saved;
    build();
    focusLine();
  }

  function forget(item: Item) {
    const scope = active?.scope;
    if (!item.forget || !scope || app.account !== active) return;
    void lossWarning(
      app,
      text().removeTitle,
      text().removeMessage(titleName(item.title)),
      text().removeConfirm,
    ).then((accepted) => {
      if (!accepted || !app.stack.isTop(screen) || app.account !== active)
        return;
      refresh(forgetWatchTitle(app.storage, scope, item.forget!));
    });
  }

  function clearAll() {
    const scope = active?.scope;
    if (!scope || app.account !== active) return;
    void lossWarning(
      app,
      text().clearTitle,
      text().clearMessage,
      text().clear,
    ).then((accepted) => {
      if (!accepted || !app.stack.isTop(screen) || app.account !== active)
        return;
      refresh(clearWatchHistory(app.storage, scope));
    });
  }

  function choose(item: Item) {
    const detail = () => app.stack.push(options.open(item.kind, item.title));
    if (!options.editable) {
      detail();
      return;
    }
    app.stack.push(
      titleMenu(
        app,
        item.note
          ? `${titleName(item.title)} · ${item.note}`
          : titleName(item.title),
        [
          { label: text().open, run: detail },
          { label: text().remove, run: () => forget(item) },
        ],
      ),
    );
  }

  const screen: Screen = {
    element,
    show() {
      if (!started) {
        started = true;
        void load();
        return;
      }
      // A detail may have changed a favorite, or playback the history.
      if (!loading && Object.keys(shelves).length > 0) build();
      focusLine();
    },
    handleKey(key) {
      if (key === "up" || key === "down") {
        const next = line + (key === "up" ? -1 : 1);
        if (next < 0 || next >= lines.length) return false;
        line = next;
        focusLine();
        return true;
      }
      if (key === "left" || key === "right")
        return lines[line]?.move(key === "left" ? -1 : 1) ?? false;
      return false;
    },
    dispose: () => loading?.abort(),
  };
  return screen;
}

export function historyScreen(
  app: App,
  open: (kind: Kind, title: Title) => Screen,
): Screen {
  return personalScreen(app, {
    heading: text().history,
    hint: text().historyHint,
    empty: text().historyEmpty,
    read: historyContent,
    open,
    editable: true,
  });
}

export function favoritesScreen(
  app: App,
  open: (kind: Kind, title: Title) => Screen,
): Screen {
  return personalScreen(app, {
    heading: favoritesLabel(),
    empty: text().favoritesEmpty,
    read: favoritesContent,
    open,
  });
}
