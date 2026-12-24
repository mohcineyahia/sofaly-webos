import type { Movie, Series } from "../api/catalog";
import { XtreamError } from "../api/errors";
import {
  normalizeTitle,
  rankTitles,
  titleKey,
  type TitleKey,
} from "../api/title-prefix";
import type { Kind, Shelf } from "../store/library";
import type { App } from "./app";
import { keyboard } from "./sign-in";
import {
  action,
  clippedLabel,
  FocusList,
  followFocus,
  type Screen,
} from "./stack";

type Match = { title: Movie | Series; key: TitleKey };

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
  const titleLabel = "Titre";
  const searchPrompt = "Saisir un mot ou une partie du titre";
  const field = action(titleLabel, () => {
    app.stack.push(
      keyboard(app, {
        label: titleLabel,
        concealed: false,
        get: () => query,
        set(value) {
          query = value;
          field.replaceChildren(clippedLabel(value || titleLabel));
          field.setAttribute(
            "aria-label",
            value.trim() ? `${titleLabel} : ${value}` : searchPrompt,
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
    matches = rankTitles(catalog, (entry) => entry.key, query);
  }

  function renderStatus() {
    const start = page * PAGE_SIZE;
    const hasQuery = normalizeTitle(query).length > 0;
    summary.textContent = outstanding
      ? "Chargement du catalogue…"
      : failed && catalog.length === 0
        ? "Le catalogue est indisponible."
        : [
            !hasQuery
              ? `Saisissez un mot ou une partie d’un titre ${kind === "movies" ? "de film" : "de série"}.`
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
      .map((entry, index) => {
        const label = `${kind === "movies" ? "Film" : "Série"} : ${entry.title.name}`;
        const button = action(label, () => {
          focus.index = index + 1;
          app.stack.push(open(entry.title));
        });
        button.replaceChildren(clippedLabel(label));
        return button;
      });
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
      key: titleKey(title.name ?? ""),
    }));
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
