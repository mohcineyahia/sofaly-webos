import type { Movie, Series } from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { App } from "./app";
import { movieDetail } from "./movie";
import { seriesDetail } from "./series";
import { keyboard } from "./sign-in";
import { action, FocusList, followFocus, type Screen } from "./stack";

type Match =
  | { kind: "movie"; title: Movie; prefix: string }
  | { kind: "series"; title: Series; prefix: string };

const PAGE_SIZE = 6;

function normalize(value: string) {
  return value.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function search(app: App): Screen {
  const element = document.createElement("section");
  element.className = "screen search";
  const heading = document.createElement("h1");
  heading.textContent = "Rechercher";
  const summary = document.createElement("p");
  summary.className = "status-message";
  summary.setAttribute("role", "status");
  const results = document.createElement("div");
  results.className = "search-results";
  let query = "";
  let catalog: Match[] = [];
  let matches: Match[] = [];
  let page = 0;
  let outstanding: AbortController | undefined;
  let loaded = false;
  let partial = false;
  let failed = false;
  const titleStart = "Début du titre";
  const searchPrompt = "Saisir le début du titre";
  const field = action(titleStart, () => {
    app.stack.push(
      keyboard(app, {
        label: titleStart,
        concealed: false,
        get: () => query,
        set(value) {
          query = value;
          field.textContent = value || titleStart;
          field.setAttribute(
            "aria-label",
            value.trim() ? `${titleStart} : ${value}` : searchPrompt,
          );
          page = 0;
          updateMatches();
          render();
        },
      }),
    );
  });
  field.setAttribute("aria-label", searchPrompt);
  const retry = action("Réessayer le chargement", () => void load());
  const focus = new FocusList([field]);
  followFocus(element, () => focus);
  element.append(heading, field, summary, results);

  function updateMatches() {
    const prefix = normalize(query);
    matches = prefix
      ? catalog.filter((entry) => entry.prefix.startsWith(prefix))
      : [];
  }

  function renderStatus() {
    const start = page * PAGE_SIZE;
    summary.textContent = outstanding
      ? "Chargement du catalogue…"
      : failed && catalog.length === 0
        ? "Le catalogue est indisponible."
        : [
            !normalize(query)
              ? "Saisissez le début d’un titre de film ou de série."
              : matches.length === 0
                ? "Aucun titre trouvé."
                : `${start + 1}–${Math.min(start + PAGE_SIZE, matches.length)} / ${matches.length}${
                    matches.length > PAGE_SIZE
                      ? " · Gauche / Droite : changer de page"
                      : ""
                  }`,
            partial ? "Résultats issus d’un catalogue partiel ou ancien." : "",
          ]
            .filter(Boolean)
            .join(" ");
  }

  function render() {
    const start = page * PAGE_SIZE;
    const buttons = matches
      .slice(start, start + PAGE_SIZE)
      .map((entry, index) =>
        action(
          `${entry.kind === "movie" ? "Film" : "Série"} : ${entry.title.name}`,
          () => {
            focus.index = index + 1;
            app.stack.push(
              entry.kind === "movie"
                ? movieDetail(app, entry.title)
                : seriesDetail(app, entry.title),
            );
          },
        ),
      );
    if (failed) buttons.push(retry);
    results.replaceChildren(...buttons);
    focus.items = [field, ...buttons];
    renderStatus();
  }

  async function load() {
    if (outstanding) return;
    const request = new AbortController();
    outstanding = request;
    renderStatus();
    const library = app.library();
    const [movies, series] = await Promise.allSettled([
      library.loadTitles("movies", request.signal),
      library.loadTitles("series", request.signal),
    ]);
    if (request.signal.aborted) return;
    outstanding = undefined;
    for (const result of [movies, series]) {
      if (
        result.status === "rejected" &&
        result.reason instanceof XtreamError &&
        result.reason.kind === "refused"
      ) {
        app.sessionRefused();
        return;
      }
    }
    const moviesShelf = movies.status === "fulfilled" ? movies.value : null;
    const seriesShelf = series.status === "fulfilled" ? series.value : null;
    const restoreFocus =
      app.stack.isTop(screen) && element.contains(document.activeElement);
    const wasRetry = focus.current === retry;
    const previous =
      focus.index > 0 && !wasRetry
        ? matches[page * PAGE_SIZE + focus.index - 1]
        : undefined;
    failed =
      !moviesShelf ||
      !seriesShelf ||
      !!(moviesShelf.refreshError || seriesShelf.refreshError);
    partial =
      failed || !!(moviesShelf?.titles.omitted || seriesShelf?.titles.omitted);
    catalog = [
      ...(moviesShelf?.titles.items ?? []).map((title): Match => ({
        kind: "movie",
        title,
        prefix: normalize(title.name ?? ""),
      })),
      ...(seriesShelf?.titles.items ?? []).map((title): Match => ({
        kind: "series",
        title,
        prefix: normalize(title.name ?? ""),
      })),
    ];
    updateMatches();
    const retained = previous
      ? matches.findIndex(
          (entry) =>
            entry.kind === previous.kind &&
            entry.title.id === previous.title.id,
        )
      : -1;
    if (retained >= 0) {
      page = Math.floor(retained / PAGE_SIZE);
      focus.index = (retained % PAGE_SIZE) + 1;
    } else {
      page = Math.min(
        page,
        Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1),
      );
      focus.index =
        wasRetry && failed
          ? Math.min(PAGE_SIZE, matches.length - page * PAGE_SIZE) + 1
          : 0;
    }
    render();
    if (restoreFocus) focus.focus();
  }

  const screen: Screen = {
    element,
    show() {
      if (!loaded) {
        loaded = true;
        void load();
      }
      focus.focus();
    },
    handleKey(key) {
      if (key === "up" || key === "down")
        return focus.move(key === "up" ? -1 : 1);
      if (key !== "left" && key !== "right") return false;
      const next = page + (key === "left" ? -1 : 1);
      if (focus.index === 0 || next < 0 || next * PAGE_SIZE >= matches.length)
        return false;
      page = next;
      focus.index = 1;
      render();
      focus.focus();
      return true;
    },
    dispose: () => outstanding?.abort(),
  };
  return screen;
}
