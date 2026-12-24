import type { Episode, Season, SeriesDetails } from "../api/catalog";
import type { StorageLike } from "../store/account";
import {
  readWatchHistory,
  watchKey,
  type WatchEntry,
  type WatchId,
} from "../store/watch-history";

export type EpisodeId = Extract<WatchId, { kind: "episode" }>;

type Successor =
  | { kind: "none" | "uncertain" }
  | { kind: "next"; season: Season; episode: Episode };

function completeEpisodes(season: Season) {
  if (season.incomplete || !season.episodes) return null;
  const episodes = season.episodes.filter((episode) => episode.number !== 0);
  if (episodes.length === 0 && season.episodes.length > 0) return null;
  return episodes.every((episode, index) => episode.number === index + 1)
    ? episodes
    : null;
}

export function nextEpisode(
  details: SeriesDetails,
  current: EpisodeId,
  seriesName: string | null,
): Successor {
  if (current.season === 0 || current.episode === 0) return { kind: "none" };
  if (
    details.id !== current.seriesId ||
    (seriesName !== null &&
      details.name !== null &&
      seriesName !== details.name) ||
    details.omittedEpisodes > 0 ||
    current.episode === null
  )
    return { kind: "uncertain" };
  const index = details.seasons.findIndex(
    (season) => season.number === current.season,
  );
  if (index < 0) return { kind: "uncertain" };
  let season = details.seasons[index];
  let episodes = completeEpisodes(season);
  if (episodes?.[current.episode - 1]?.id !== current.id)
    return { kind: "uncertain" };
  let episode = episodes[current.episode];
  for (let i = index + 1; !episode && i < details.seasons.length; i++) {
    const next = details.seasons[i];
    if (next.number !== season.number + 1) return { kind: "uncertain" };
    season = next;
    episodes = completeEpisodes(season);
    if (!episodes) return { kind: "uncertain" };
    episode = episodes[0];
  }
  if (!episode) return { kind: "none" };
  return episode.extension
    ? { kind: "next", season, episode }
    : { kind: "uncertain" };
}

/** Undefined is uncertainty; null is a known unstarted episode. */
export function nextHistory(
  storage: StorageLike,
  scope: string,
  episode: EpisodeId,
): WatchEntry | null | undefined {
  const { entries, incomplete } = readWatchHistory(storage, scope);
  const match = entries.find((entry) => watchKey(entry) === watchKey(episode));
  if (!match) return incomplete ? undefined : null;
  if (
    match.kind === "episode" &&
    match.season === episode.season &&
    match.episode === episode.episode
  ) {
    return match;
  }
}

export function sameNextHistory(
  expected: WatchEntry | null,
  current: ReturnType<typeof nextHistory>,
) {
  if (expected === null || current == null) return expected === current;
  return (
    expected.updatedAt === current.updatedAt &&
    expected.position === current.position &&
    expected.duration === current.duration &&
    expected.watched === current.watched
  );
}
