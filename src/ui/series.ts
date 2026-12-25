import {
  getSeriesInfo,
  type Episode,
  type Season,
  type Series,
  type SeriesDetails,
} from "../api/catalog";
import { XtreamError } from "../api/errors";
import { watchEntries, watchProgress } from "../store/watch-history";
import type { App } from "./app";
import { detailRequest, detailView } from "./detail";
import { episodeLabel, episodePlayable, seasonLabel } from "./episode";
import { favoriteControls } from "./favorites";
import { setProgress } from "./progress";
import { playTitle } from "./resume";
import { counted, messages } from "./i18n";
import { FocusList, action, type Screen } from "./stack";

const text = messages(
  {
    kind: "Série",
    untitled: "Série sans titre",
    seasons: "Saisons",
    episodes: "Épisodes",
    unknownFormat: "Le format de cet épisode est inconnu.",
    unknownEpisodes: "La liste des épisodes de cette saison est inconnue.",
    noEpisodes: "Cette saison ne contient aucun épisode.",
    omitted: "épisode écarté.",
    omitteds: "épisodes écartés.",
    noSeasons: "Aucune saison disponible.",
    finished: "vu",
    started: (percent: number) => `vu à ${percent} %`,
  },
  {
    kind: "Series",
    untitled: "Untitled series",
    seasons: "Seasons",
    episodes: "Episodes",
    unknownFormat: "This episode’s format is unknown.",
    unknownEpisodes: "This season’s episode list is unknown.",
    noEpisodes: "This season has no episodes.",
    omitted: "episode left out.",
    omitteds: "episodes left out.",
    noSeasons: "No season available.",
    finished: "watched",
    started: (percent: number) => `${percent}% watched`,
  },
);

export function seriesDetail(app: App, series: Series): Screen {
  const view = detailView(text().kind, series.name ?? text().untitled);
  view.artwork(series.poster);
  const synopsis = document.createElement("p");
  synopsis.hidden = true;
  view.summary.append(synopsis);

  const seasonRow = document.createElement("div");
  seasonRow.className = "detail-seasons";
  seasonRow.setAttribute("role", "group");
  seasonRow.setAttribute("aria-label", text().seasons);
  seasonRow.hidden = true;
  const favorite = favoriteControls(
    app,
    { kind: "series", id: series.id },
    view.summary,
    () => {
      if (!view.status.focus()) seasons.focus();
    },
  );
  const omitted = document.createElement("p");
  omitted.className = "status-message detail-omitted";
  omitted.hidden = true;
  const episodeColumn = document.createElement("div");
  episodeColumn.className = "detail-episodes";
  episodeColumn.setAttribute("role", "group");
  episodeColumn.setAttribute("aria-label", text().episodes);
  episodeColumn.hidden = true;
  view.controls.replaceChildren(
    favorite.element,
    seasonRow,
    omitted,
    view.status.element,
    episodeColumn,
  );

  const seasons = new FocusList([]);
  const episodes = new FocusList([]);
  episodes.scroller = episodeColumn;
  const episodeVisits = new Map<number, Episode["id"]>();
  const leave = () => app.stack.dismiss(screen);
  let applied: number | null = null;
  let inEpisodes = false;
  let details: SeriesDetails | undefined;
  let returning: { details: SeriesDetails; episode: Episode } | undefined;
  let listedEpisodes: readonly Episode[] = [];

  /** Started and finished episodes carry how far they were watched, also in words. */
  function showProgress() {
    const scope = app.account?.scope;
    const find = scope ? watchEntries(app.storage, scope) : undefined;
    episodes.items.forEach((button, rank) => {
      const episode = listedEpisodes[rank];
      const share =
        find && episode
          ? watchProgress(
              find({
                kind: "episode",
                id: episode.id,
                seriesId: episode.seriesId,
                season: episode.season,
                episode: episode.number,
              }),
            )
          : undefined;
      setProgress(button, share);
      if (share === undefined || !episode) button.removeAttribute("aria-label");
      else
        button.setAttribute(
          "aria-label",
          `${episodeLabel(episode)}, ${
            share >= 1
              ? text().finished
              : text().started(Math.max(1, Math.round(share * 100)))
          }`,
        );
    });
  }

  view.element.addEventListener("focusin", (event) => {
    if (!(event.target instanceof HTMLElement)) return;
    const episode = episodes.items.indexOf(event.target);
    inEpisodes = episode >= 0;
    if (inEpisodes) episodes.index = episode;
    const season = seasons.items.indexOf(event.target);
    if (season >= 0) seasons.index = season;
  });

  function focusSeason() {
    if (applied !== null) seasons.index = applied;
    inEpisodes = false;
    seasons.focus();
  }

  function enterEpisodes() {
    if (episodes.items.length === 0) return false;
    inEpisodes = true;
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
        const playable = episodePlayable(season, episode, {
          seriesName: details?.name ?? series.name,
          onNextStarted: (details, episode) => {
            returning = { details, episode };
          },
        });
        if (!playable) {
          view.status.set({
            kind: "notice",
            message: text().unknownFormat,
          });
          return;
        }
        view.status.set(null);
        playTitle(app, playable);
      }),
    );
    const lastVisited = episodeVisits.get(season.number);
    episodes.index = Math.max(
      0,
      listed.findIndex((episode) => episode.id === lastVisited),
    );
    listedEpisodes = listed;
    showProgress();
    episodeColumn.replaceChildren(...episodes.items);
    episodeColumn.hidden = episodes.items.length === 0;
    if (enterEpisodes()) return;
    view.status.set({
      kind: "notice",
      message:
        season.episodes === null ? text().unknownEpisodes : text().noEpisodes,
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
    omitted.textContent = counted(count, text().omitted, text().omitteds);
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
        message: text().noSeasons,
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
      if (returning) {
        const { details, episode } = returning;
        returning = undefined;
        render(details);
        const index = details.seasons.findIndex(
          (season) => season.number === episode.season,
        );
        if (index >= 0) {
          episodeVisits.set(episode.season, episode.id);
          applySeason(details.seasons[index], index);
          return;
        }
      }
      favorite.show();
      showProgress();
      if (inEpisodes) {
        episodes.focus();
      } else if (!view.status.focus()) {
        seasons.focus();
      }
    },
    handleKey(key) {
      if (inEpisodes) {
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
          }
          return moved;
        }
      } else if (favorite.handleKey(key)) {
        return true;
      } else if (
        seasons.current &&
        seasonRow.contains(document.activeElement)
      ) {
        if (key === "left" || key === "right") {
          return seasons.move(key === "left" ? -1 : 1);
        }
        if (key === "down" && seasons.index === applied) return enterEpisodes();
      }
      return false;
    },
    dispose() {
      request.dispose();
      view.dispose();
    },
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
