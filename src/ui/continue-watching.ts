import type { Movie, Series } from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { Kind, Shelf } from "../store/library";
import {
  readWatchHistory,
  resumePoint,
  watchKey,
  type WatchEntry,
} from "../store/watch-history";
import type { App } from "./app";
import type { PersonalRow } from "./home";
import { moviePlayable } from "./movie";
import type { Playable } from "./playback";
import { resumeChoice } from "./resume";
import { episodeLabel, seasonLabel } from "./series";
import { titleName } from "./tile";
import { counted, messages } from "./i18n";

const text = messages(
  {
    row: "Continuer à regarder",
    note: (season: number, episode: number | null) =>
      `Saison ${season} · ${episode === null ? "Épisode" : `Ép. ${episode}`}`,
    unavailable: "reprise indisponible",
    unavailables: "reprises indisponibles",
  },
  {
    row: "Continue watching",
    note: (season: number, episode: number | null) =>
      `Season ${season} · ${episode === null ? "Episode" : `Ep. ${episode}`}`,
    unavailable: "resume point unavailable",
    unavailables: "resume points unavailable",
  },
);

async function movie(
  app: App,
  title: Movie,
  watch: WatchEntry,
  signal: AbortSignal,
): Promise<Playable> {
  const details = await app.library().movieDetails(title.id, signal);
  const file = moviePlayable(title, details);
  if (!file) throw new XtreamError("conflict");
  return {
    title: details.name ?? titleName(title),
    type: "movie",
    id: title.id,
    ...file,
    watch,
  };
}

async function episode(
  app: App,
  title: Series,
  watch: Extract<WatchEntry, { kind: "episode" }>,
  signal: AbortSignal,
): Promise<Playable> {
  const details = await app.library().seriesDetails(title.id, signal);
  const season = details.seasons.find(({ number }) => number === watch.season);
  const episode = season?.episodes?.find(
    ({ id, number }) => id === watch.id && number === watch.episode,
  );
  if (
    details.id !== title.id ||
    (title.name && details.name && title.name !== details.name) ||
    !season ||
    !episode?.extension
  )
    throw new XtreamError("conflict");
  return {
    title: `${details.name ?? titleName(title)} · ${seasonLabel(season)} · ${episodeLabel(episode)}`,
    type: "series",
    id: episode.id,
    extension: episode.extension,
    textSources: episode.textSources,
    watch,
  };
}

export function continueWatching(
  app: App,
  shelves: Readonly<Partial<Record<Kind, Shelf<Kind>>>>,
): PersonalRow {
  const row: PersonalRow = { label: text().row, titles: [] };
  if (!app.account) return row;
  const { entries } = readWatchHistory(app.storage, app.account.scope);
  const eligible = entries.flatMap((entry) => {
    const point = resumePoint(entry);
    return point ? [{ entry, point }] : [];
  });
  if (!eligible.length) return row;
  const movies = new Map(
    shelves.movies?.titles.items.map((item) => [item.id, item]),
  );
  const series = new Map(
    shelves.series?.titles.items.map((item) => [item.id, item]),
  );
  let unavailable = 0;
  for (const { entry, point } of eligible) {
    const key = watchKey(entry);
    if (entry.kind === "movie") {
      const title = movies.get(entry.id);
      if (title && "extension" in title) {
        row.titles.push({
          kind: "movies",
          key,
          title,
          open: () =>
            resumeChoice(app, titleName(title), point, (signal) =>
              movie(app, title, entry, signal),
            ),
        });
      } else unavailable++;
    } else {
      const title = series.get(entry.seriesId);
      if (title) {
        const note = text().note(entry.season, entry.episode);
        row.titles.push({
          kind: "series",
          key,
          title,
          note,
          open: () =>
            resumeChoice(
              app,
              `${titleName(title)} · ${note}`,
              point,
              (signal) => episode(app, title, entry, signal),
            ),
        });
      } else unavailable++;
    }
  }
  if (unavailable)
    row.notice = counted(unavailable, text().unavailable, text().unavailables);
  return row;
}
