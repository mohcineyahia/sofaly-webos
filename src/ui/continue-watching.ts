import type { Movie, Series } from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { Kind, Shelf } from "../store/library";
import {
  pointProgress,
  readWatchHistory,
  resumePoint,
  watchKey,
  type NextRef,
  type WatchEntry,
  type WatchSample,
} from "../store/watch-history";
import type { App } from "./app";
import type { Section } from "./home";
import { episodePlayable } from "./episode";
import type { PersonalRow } from "./home";
import type { Screen } from "./stack";
import { moviePlayable } from "./movie";
import type { Playable } from "./playback";
import { resumeChoice } from "./resume";
import { titleName, type Title } from "./tile";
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
  watch: Pick<
    Extract<WatchEntry, { kind: "episode" }>,
    "id" | "season" | "episode"
  >,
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
    !episode
  )
    throw new XtreamError("conflict");
  const playable = episodePlayable(season, episode, {
    seriesName: details.name ?? title.name,
  });
  if (!playable) throw new XtreamError("conflict");
  return playable;
}

type Found =
  | { entry: WatchEntry; point: WatchSample }
  | { entry: Extract<WatchEntry, { kind: "episode" }>; next: NextRef };

export function continueWatching(
  app: App,
  shelves: Readonly<Partial<Record<Kind, Shelf<Kind>>>>,
  /** The title's detail screen, offered beside Resume and Start over. */
  detail?: (kind: Section, title: Title) => Screen,
): PersonalRow {
  const details = (kind: Section, title: Title) =>
    detail ? () => detail(kind, title) : undefined;
  const row: PersonalRow = { label: text().row, titles: [] };
  if (!app.account) return row;
  const { entries } = readWatchHistory(app.storage, app.account.scope);
  // A series shows once, at its most recent episode: resumed, or the next one after a
  // finished episode. A finished last episode, or one with an unknown successor, hides it.
  const claimed = new Set<string>();
  const eligible = entries.flatMap((entry): Found[] => {
    const point = resumePoint(entry);
    if (entry.kind === "movie") return point ? [{ entry, point }] : [];
    if (!point && !entry.watched) return [];
    if (claimed.has(entry.seriesId)) return [];
    claimed.add(entry.seriesId);
    if (point) return [{ entry, point }];
    return entry.next ? [{ entry, next: entry.next }] : [];
  });
  if (!eligible.length) return row;
  const movies = new Map(
    shelves.movies?.titles.items.map((item) => [item.id, item]),
  );
  const series = new Map(
    shelves.series?.titles.items.map((item) => [item.id, item]),
  );
  let unavailable = 0;
  for (const found of eligible) {
    const { entry } = found;
    // A series keeps its tile identity while it moves on to another episode.
    const key =
      entry.kind === "movie" ? watchKey(entry) : `series:${entry.seriesId}`;
    if ("next" in found) {
      const { seriesId } = found.entry;
      const title = series.get(seriesId);
      if (!title) {
        unavailable++;
        continue;
      }
      const next = found.next;
      const note = text().note(next.season, next.episode);
      row.titles.push({
        kind: "series",
        key,
        title,
        note,
        open: () =>
          resumeChoice(
            app,
            `${titleName(title)} · ${note}`,
            undefined,
            (signal) => episode(app, title, next, signal),
            details("series", title),
          ),
      });
      continue;
    }
    const { point } = found;
    if (entry.kind === "movie") {
      const title = movies.get(entry.id);
      if (title && "extension" in title) {
        row.titles.push({
          kind: "movies",
          key,
          title,
          progress: pointProgress(point),
          open: () =>
            resumeChoice(
              app,
              titleName(title),
              point,
              (signal) => movie(app, title, entry, signal),
              details("movies", title),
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
          progress: pointProgress(point),
          open: () =>
            resumeChoice(
              app,
              `${titleName(title)} · ${note}`,
              point,
              (signal) => episode(app, title, entry, signal),
              details("series", title),
            ),
        });
      } else unavailable++;
    }
  }
  if (unavailable)
    row.notice = counted(unavailable, text().unavailable, text().unavailables);
  return row;
}
