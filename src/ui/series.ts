import {
  getSeriesInfo,
  type Episode,
  type Season,
  type Series,
  type SeriesDetails,
} from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { App } from "./app";
import { detailRequest, detailView } from "./detail";
import { mkvTest } from "./mkv-test";
import { playback, type Playable } from "./playback";
import { FocusList, action, type Screen } from "./stack";

function seasonLabel(season: Season) {
  return season.name ?? `Saison ${season.number}`;
}

function episodeLabel({ title, number }: Episode) {
  if (number === null) return title ?? "Épisode sans titre";
  return title ? `Épisode ${number} — ${title}` : `Épisode ${number}`;
}

export function seriesDetail(app: App, series: Series): Screen {
  const view = detailView("Série", series.name ?? "Série sans titre");
  view.artwork(series.poster);
  const synopsis = document.createElement("p");
  synopsis.hidden = true;
  view.summary.append(synopsis);

  const seasonRow = document.createElement("div");
  seasonRow.className = "detail-seasons";
  seasonRow.setAttribute("role", "group");
  seasonRow.setAttribute("aria-label", "Saisons");
  seasonRow.hidden = true;
  const summaryCue = document.createElement("p");
  summaryCue.className = "status-message detail-summary-cue";
  summaryCue.hidden = true;
  summaryCue.textContent = "Haut : lire le résumé";
  view.summary.tabIndex = -1;
  const omitted = document.createElement("p");
  omitted.className = "status-message detail-omitted";
  omitted.hidden = true;
  const episodeColumn = document.createElement("div");
  episodeColumn.className = "detail-episodes";
  episodeColumn.setAttribute("role", "group");
  episodeColumn.setAttribute("aria-label", "Épisodes");
  episodeColumn.hidden = true;
  view.controls.replaceChildren(
    summaryCue,
    seasonRow,
    omitted,
    view.status.element,
    episodeColumn,
  );

  const seasons = new FocusList([]);
  const episodes = new FocusList([]);
  const episodeVisits = new Map<number, Episode["id"]>();
  const leave = () => app.stack.dismiss(screen);
  let applied: number | null = null;
  let inEpisodes = false;
  let readingSummary = false;
  let details: SeriesDetails | undefined;

  function summaryOverflows() {
    return !!details && view.summary.scrollHeight > view.summary.clientHeight;
  }

  function playable(season: Season, episode: Episode): Playable | null {
    return episode.extension
      ? {
          title: `${view.heading.textContent} — ${seasonLabel(season)} — ${episodeLabel(episode)}`,
          type: "series",
          id: episode.id,
          extension: episode.extension,
          textSources: episode.textSources,
        }
      : null;
  }

  function testable() {
    const season = applied === null ? undefined : details?.seasons[applied];
    const episode = season?.episodes?.[episodes.index];
    const item = season && episode && playable(season, episode);
    return item?.extension.toLowerCase() === "mkv" ? item : null;
  }

  function updateSummaryCue() {
    const hint = inEpisodes
      ? testable() && "Bleu : test MKV"
      : summaryOverflows() && "Haut : lire le résumé";
    summaryCue.hidden = !readingSummary && !hint;
    summaryCue.textContent = readingSummary
      ? "Haut / Bas : défiler · OK ou Retour : quitter le résumé"
      : hint || "";
  }

  function focusSeason() {
    if (applied !== null) seasons.index = applied;
    inEpisodes = false;
    updateSummaryCue();
    seasons.focus();
  }

  function enterEpisodes() {
    if (episodes.items.length === 0) return false;
    inEpisodes = true;
    updateSummaryCue();
    episodes.focus();
    return true;
  }

  function applySeason(season: Season, index: number) {
    applied = seasons.index = index;
    seasons.items.forEach((button, i) =>
      button.setAttribute("aria-pressed", String(i === index)),
    );
    view.status.set(null);
    const listed = season.episodes ?? [];
    episodes.items = listed.map((episode, rank) =>
      action(episodeLabel(episode), () => {
        inEpisodes = true;
        episodes.index = rank;
        episodeVisits.set(season.number, episode.id);
        episodes.focus();
        const item = playable(season, episode);
        if (!item) {
          view.status.set({
            kind: "notice",
            message: "Le format de cet épisode est inconnu.",
          });
          return;
        }
        view.status.set(null);
        app.stack.push(playback(app, item));
      }),
    );
    const lastVisited = episodeVisits.get(season.number);
    episodes.index = Math.max(
      0,
      listed.findIndex((episode) => episode.id === lastVisited),
    );
    episodeColumn.replaceChildren(...episodes.items);
    episodeColumn.hidden = episodes.items.length === 0;
    if (enterEpisodes()) return;
    view.status.set({
      kind: "notice",
      message:
        season.episodes === null
          ? "La liste des épisodes de cette saison est inconnue."
          : "Cette saison ne contient aucun épisode.",
    });
    focusSeason();
  }

  function render(result: SeriesDetails) {
    if (
      result.id !== series.id ||
      (series.name && result.name && series.name !== result.name)
    ) {
      throw new XtreamError("conflict");
    }
    details = result;
    view.heading.textContent = result.name ?? view.heading.textContent;
    synopsis.textContent = result.plot;
    synopsis.hidden = !result.plot;
    const poster = result.poster ?? series.poster;
    view.artwork(poster, result.backdrop ?? poster);
    const count = result.omittedEpisodes;
    omitted.hidden = count === 0;
    omitted.textContent =
      count === 1 ? "1 épisode écarté." : `${count} épisodes écartés.`;
    seasons.items = result.seasons.map((season, index) => {
      const button = action(seasonLabel(season), () =>
        applySeason(season, index),
      );
      button.setAttribute("aria-pressed", "false");
      return button;
    });
    if (seasons.items.length > 0) {
      seasonRow.replaceChildren(...seasons.items);
      seasonRow.hidden = false;
    } else {
      view.status.set({
        kind: "error",
        message: "Aucune saison disponible.",
        leave,
      });
    }
  }

  let started = false;
  const screen: Screen = {
    element: view.element,
    show() {
      if (!started) {
        started = true;
        void request.start();
        return;
      }
      updateSummaryCue();
      if (inEpisodes) {
        episodes.focus();
      } else if (!view.status.focus()) {
        seasons.focus();
      }
    },
    handleKey(key) {
      if (readingSummary) {
        if (key === "back" || key === "ok") {
          readingSummary = false;
          updateSummaryCue();
          if (!view.status.focus()) seasons.focus();
          return true;
        }
        if (key === "up" || key === "down") {
          const before = view.summary.scrollTop;
          view.summary.scrollTop += key === "down" ? 160 : -160;
          return view.summary.scrollTop !== before;
        }
        return false;
      }
      if (inEpisodes) {
        const item = key === "blue" && testable();
        if (item) {
          app.stack.push(mkvTest(app, item));
          return true;
        }
        if (key === "back" || (key === "up" && episodes.index === 0)) {
          focusSeason();
          return true;
        }
        if (key === "up" || key === "down") {
          const moved = episodes.move(key === "up" ? -1 : 1);
          const appliedSeason =
            applied === null ? undefined : details?.seasons[applied];
          const episode = appliedSeason?.episodes?.[episodes.index];
          if (moved && appliedSeason && episode) {
            episodeVisits.set(appliedSeason.number, episode.id);
            view.status.set(null);
            updateSummaryCue();
          }
          return moved;
        }
      } else if (key === "up" && summaryOverflows()) {
        readingSummary = true;
        updateSummaryCue();
        view.summary.focus({ preventScroll: true });
        return true;
      } else if (seasons.current) {
        if (key === "left" || key === "right") {
          return seasons.move(key === "left" ? -1 : 1);
        }
        if (key === "down" && seasons.index === applied) return enterEpisodes();
      }
      return false;
    },
    dispose: () => request.dispose(),
  };
  const request = detailRequest(
    app,
    screen,
    view.status,
    (account, signal) => getSeriesInfo(account, series.id, { signal }),
    render,
  );
  return screen;
}
