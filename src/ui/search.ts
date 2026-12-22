import type { Movie, Series } from "../api/catalog";
import { XtreamError } from "../api/errors";
import {
  commonStarts,
  matchesTitlePrefix,
  matchesWordStart,
  normalizeTitle,
} from "../api/title-prefix";
import type { Kind, Shelf } from "../store/library";
import type { App } from "./app";
import { keyboard } from "./sign-in";
import { action, FocusList, followFocus, type Screen } from "./stack";

type Match = { title: Movie | Series; prefix: string };

const PAGE_SIZE = 6;

export function search(
  app: App,
  initial: Shelf<Kind>,
  open: (title: Movie | Series) => Screen,
  onReload: (shelf: Shelf<Kind>) => void,
): Screen {
  const { kind } = initial;
  const element = document.createElement("section");
  element.className = "screen search";
  const heading = document.createElement("h1");
  heading.textContent =
    kind === "movies" ? "Rechercher un film" : "Rechercher une série";
  const summary = document.createElement("p");
  summary.className = "status-message";
  summary.setAttribute("role", "status");
  const debug = document.createElement("small");
  debug.hidden = true;
  const results = document.createElement("div");
  results.className = "search-results";
  let query = "";
  let catalog: Match[] = [];
  let matches: Match[] = [];
  let page = 0;
  let outstanding: AbortController | undefined;
  let categoryOnly = false;
  let partial = false;
  let failed = false;
  let categories: number | null = null;
  let searchable = 0;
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
  element.append(heading, field, summary, debug, results);

  function updateMatches() {
    const prefix = normalizeTitle(query);
    matches = prefix
      ? catalog.filter((entry) => matchesTitlePrefix(entry.prefix, prefix))
      : [];
  }

  function renderStatus() {
    const start = page * PAGE_SIZE;
    const hasPrefix = normalizeTitle(query).length > 0;
    debug.hidden = !!outstanding || !hasPrefix || matches.length > 0;
    if (debug.hidden) {
      debug.textContent = "";
    } else {
      const prefix = normalizeTitle(query);
      const wordStarts = catalog.filter((entry) =>
        matchesWordStart(entry.prefix, prefix),
      ).length;
      const [start] = commonStarts(
        catalog.map((entry) => entry.title.name ?? ""),
        1,
      );
      debug.textContent =
        `Diagnostic : catalogue ${catalog.length} · catégories ${categories ?? "indisponibles"} · champ name ${searchable} · correspondances 0` +
        ` · début de mot ${wordStarts} · forme « ${start?.shape ?? "aucune"} » ×${start?.count ?? 0}`;
    }
    summary.textContent = outstanding
      ? "Chargement du catalogue…"
      : failed && catalog.length === 0
        ? "Le catalogue est indisponible."
        : [
            !hasPrefix
              ? `Saisissez le début d’un titre ${kind === "movies" ? "de film" : "de série"}.`
              : matches.length === 0
                ? partial
                  ? "Aucun titre trouvé dans les listes disponibles."
                  : "Aucun titre trouvé."
                : `${start + 1}–${Math.min(start + PAGE_SIZE, matches.length)} / ${matches.length}${
                    matches.length > PAGE_SIZE
                      ? " · Gauche / Droite : changer de page"
                      : ""
                  }`,
            categoryOnly
              ? "Listes par catégorie : liste complète non confirmée."
              : "",
            partial && !categoryOnly
              ? "Résultats issus d’un catalogue partiel ou ancien."
              : "",
            failed && categoryOnly
              ? "Certaines listes n’ont pas pu être actualisées."
              : "",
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
          `${kind === "movies" ? "Film" : "Série"} : ${entry.title.name}`,
          () => {
            focus.index = index + 1;
            app.stack.push(open(entry.title));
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
    try {
      const shelf = await app.library().load(kind, {
        signal: request.signal,
        refresh: true,
      });
      if (request.signal.aborted) return;
      replaceCatalog(shelf);
      onReload(shelf);
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof XtreamError && error.kind === "refused") {
        app.sessionRefused();
        return;
      }
      failed = true;
      partial = true;
    } finally {
      outstanding = undefined;
      if (!request.signal.aborted) renderStatus();
    }
  }

  function replaceCatalog(shelf: Shelf<Kind>) {
    const restoreFocus =
      app.stack.isTop(screen) && element.contains(document.activeElement);
    const wasRetry = focus.current === retry;
    const previous =
      focus.index > 0 && !wasRetry
        ? matches[page * PAGE_SIZE + focus.index - 1]
        : undefined;
    failed = !!(shelf.refreshError || shelf.categoryError);
    categoryOnly = shelf.titles.categoryOnly === true;
    partial =
      failed || categoryOnly || !shelf.fresh || shelf.titles.omitted > 0;
    catalog = shelf.titles.items.map((title) => ({
      title,
      prefix: normalizeTitle(title.name ?? ""),
    }));
    categories = shelf.categories?.items.length ?? null;
    searchable = catalog.filter((entry) => entry.prefix.length > 0).length;
    updateMatches();
    const retained = previous
      ? matches.findIndex((entry) => entry.title.id === previous.title.id)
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
    show: () => focus.focus(),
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
  replaceCatalog(initial);
  return screen;
}
