import type { Kind, Shelf } from "../store/library";
import {
  favoriteKey,
  readFavorites,
  saveFavorite,
  type Favorite,
} from "../store/favorites";
import type { App } from "./app";
import type { PersonalRow } from "./home";
import type { Key } from "./keys";
import { action } from "./stack";

export const FAVORITES_LABEL = "Favoris";

export function favoritesRow(
  app: App,
  shelves: Readonly<Partial<Record<Kind, Shelf<Kind>>>>,
): PersonalRow {
  const entries = app.account
    ? readFavorites(app.storage, app.account.scope)
    : [];
  const titles: PersonalRow["titles"] = [];
  if (entries.length > 0) {
    const catalogs = {
      movies: new Map(
        shelves.movies?.titles.items.map((item) => [item.id, item]),
      ),
      series: new Map(
        shelves.series?.titles.items.map((item) => [item.id, item]),
      ),
    };
    for (const { kind, id } of entries) {
      const title = catalogs[kind].get(id);
      if (title) titles.push({ kind, title });
    }
  }
  return { label: FAVORITES_LABEL, titles };
}

/** The secondary detail stop: primary control -> favorite -> scrollable synopsis. */
export function favoriteControls(
  app: App,
  entry: Favorite,
  summary: HTMLElement,
  restore: () => void,
) {
  const scope = app.account?.scope;
  let selected =
    !!scope &&
    readFavorites(app.storage, scope).some(
      (item) => favoriteKey(item) === favoriteKey(entry),
    );
  const element = document.createElement("div");
  element.className = "detail-user-action";
  element.hidden = true;
  const message = document.createElement("p");
  message.className = "caption";
  message.setAttribute("role", "status");
  message.hidden = true;
  const cue = document.createElement("p");
  cue.className = "caption detail-summary-cue";
  cue.hidden = true;
  const button = action("Favori", () => {
    if (
      !scope ||
      app.account?.scope !== scope ||
      !saveFavorite(app.storage, scope, entry, !selected)
    ) {
      message.textContent = "Impossible de modifier les favoris.";
      message.hidden = false;
      return;
    }
    selected = !selected;
    button.setAttribute("aria-pressed", String(selected));
    message.hidden = true;
  });
  button.classList.add("detail-favorite");
  button.setAttribute("aria-pressed", String(selected));
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const star = document.createElementNS(svg.namespaceURI, "path");
  star.setAttribute(
    "d",
    "M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z",
  );
  svg.append(star);
  button.prepend(svg);
  element.append(button, cue, message);
  summary.tabIndex = -1;
  let previous: HTMLElement | null = null;

  const overflows = () => summary.scrollHeight > summary.clientHeight;
  const updateCue = () => {
    const reading = document.activeElement === summary;
    cue.hidden =
      !overflows() || (!reading && document.activeElement !== button);
    cue.textContent = reading
      ? "Haut / Bas : défiler · OK ou Retour : quitter le résumé"
      : "Haut : lire le résumé";
  };
  for (const control of [button, summary]) {
    control.addEventListener("focus", updateCue);
    control.addEventListener("blur", (event) => {
      cue.hidden = true;
      if (event.relatedTarget !== button && event.relatedTarget !== summary)
        previous = null;
    });
  }

  return {
    element,
    show() {
      element.hidden = !scope;
    },
    handleKey(key: Key) {
      if (element.hidden) return false;
      const current = document.activeElement;
      if (current === summary) {
        if (key === "back" || key === "ok") {
          button.focus();
          return true;
        }
        if (key === "up" || key === "down") {
          const before = summary.scrollTop;
          summary.scrollTop += key === "down" ? 160 : -160;
          return summary.scrollTop !== before;
        }
        return false;
      }
      if (current === button) {
        if (key === "down") {
          if (previous?.isConnected && !previous.closest("[hidden]"))
            previous.focus();
          else restore();
          return true;
        }
        if (key === "up" && overflows()) {
          summary.focus({ preventScroll: true });
          return true;
        }
        return false;
      }
      if (key !== "up") return false;
      previous = current instanceof HTMLElement ? current : null;
      button.focus();
      return true;
    },
  };
}
