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
import { nameContent } from "./names";
import { PosterRow } from "./row";
import { keyboard } from "./sign-in";
import { action, clippedLabel, type Screen } from "./stack";
import { titleName, type MissingArt } from "./tile";

type Match = { title: Movie | Series; key: TitleKey };
/** Focus stops, top to bottom: the query, Retry when a read failed, then the results. */
type Zone = "field" | "retry" | "results";

const count = (total: number, noun: string) =>
  `${total.toLocaleString("fr-FR")} ${noun}${total > 1 ? "s" : ""}`;

/**
 * Search within one section (Films or Séries). Results are a row of posters that slides
 * under a fixed focus, like a Home row; the footer names the focused title in full.
 */
export function search(
  app: App,
  initial: Shelf<Kind>,
  open: (title: Movie | Series) => Screen,
  onReload: (shelf: Shelf<Kind>) => void,
): Screen {
  const { kind } = initial;
  const element = document.createElement("section");
  element.className = "screen search";
  const ambient = new Ambient();
  const header = document.createElement("header");
  header.className = "search-header";
  const heading = document.createElement("h1");
  heading.textContent =
    kind === "movies" ? "Rechercher un film" : "Rechercher une série";
  const summary = document.createElement("p");
  summary.className = "status-message";
  summary.setAttribute("role", "status");
  const results = document.createElement("div");
  results.className = "search-results";
  const footer = document.createElement("footer");
  footer.className = "search-footer";
  const footerTitle = document.createElement("h2");
  footerTitle.className = "footer-title";
  const position = document.createElement("span");
  position.className = "caption";
  footer.append(footerTitle, position);
  const missing: MissingArt = new Set();
  let query = "";
  let catalog: Match[] = [];
  let matches: Match[] = [];
  let row: PosterRow | null = null;
  let zone: Zone = "field";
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
          field.classList.toggle("is-empty", !value);
          field.setAttribute(
            "aria-label",
            value.trim() ? `${titleLabel} : ${value}` : searchPrompt,
          );
          updateMatches();
          render(0);
        },
      }),
    );
  });
  field.classList.add("search-field", "is-empty");
  field.setAttribute("aria-label", searchPrompt);
  const retry = action("Réessayer le chargement", () => void load());
  header.append(heading, field, summary, retry);
  element.append(ambient.element, header, results, footer);

  // Focus moved by other means (pointer, Tab) keeps the remembered stop in step.
  element.addEventListener("focusin", (event) => {
    const target = event.target as HTMLElement;
    if (target === field) zone = "field";
    else if (target === retry) zone = "retry";
    else if (row && target.dataset.index) {
      zone = "results";
      const at = Number(target.dataset.index);
      // Redraw so the newly focused poster is not left faded or off its slot.
      if (row.index !== at) {
        row.index = at;
        row.focus();
      }
      followResult();
    }
  });

  function stops(): Zone[] {
    const list: Zone[] = ["field"];
    if (failed) list.push("retry");
    if (row) list.push("results");
    return list;
  }

  function focusZone() {
    if (!stops().includes(zone)) zone = "field";
    if (zone === "results" && row) {
      row.focus();
      followResult();
    } else (zone === "retry" ? retry : field).focus({ preventScroll: true });
  }

  function updateMatches() {
    matches = rankTitles(catalog, (entry) => entry.key, query);
  }

  function renderStatus() {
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
                : `${count(matches.length, "titre")} trouvé${matches.length > 1 ? "s" : ""}.`,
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

  /** Redraws the results with the focus on `index` (clamped). */
  function render(index: number) {
    retry.hidden = !failed;
    if (matches.length === 0) {
      row = null;
      results.replaceChildren();
    } else {
      row = new PosterRow({
        key: "results",
        heading: [document.createTextNode("Résultats")],
        titles: matches.map((entry) => entry.title),
        open: (title) => app.stack.push(open(title)),
        missing,
      });
      row.index = Math.max(0, Math.min(index, matches.length - 1));
      row.mount(true);
      results.replaceChildren(row.element);
    }
    followResult();
    renderStatus();
  }

  /** The footer and the ambient light follow the focused result. */
  function followResult() {
    const title = row?.title;
    footer.hidden = !title;
    if (!title || !row) {
      footerTitle.replaceChildren();
      position.textContent = "";
      ambient.show(null);
      return;
    }
    footerTitle.replaceChildren(...nameContent(titleName(title)));
    position.textContent = `${(row.index + 1).toLocaleString("fr-FR")} sur ${matches.length.toLocaleString("fr-FR")}`;
    const art = title.poster;
    ambient.show(art && !missing.has(art) ? art : null);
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
    const wasRetry = zone === "retry";
    const previous = zone === "results" ? row?.title : undefined;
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
      ? matches.findIndex((entry) => entry.title.id === previous.id)
      : -1;
    zone = retained >= 0 ? "results" : wasRetry && failed ? "retry" : "field";
    render(Math.max(0, retained));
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
      if ((key === "left" || key === "right") && zone === "results" && row) {
        const moved = row.move(key === "left" ? -1 : 1);
        if (moved) followResult();
        return moved;
      }
      return false;
    },
    dispose() {
      outstanding?.abort();
      ambient.dispose();
    },
  };
  replaceCatalog(initial);
  return screen;
}
