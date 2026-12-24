import type { Episode, Season, SeriesDetails } from "../api/catalog";
import { messages } from "./i18n";
import type { Playable } from "./playback";

const text = messages(
  {
    season: (number: number) => `Saison ${number}`,
    untitledEpisode: "Épisode sans titre",
    episode: (number: number) => `Épisode ${number}`,
    untitledSeries: "Série sans titre",
  },
  {
    season: (number: number) => `Season ${number}`,
    untitledEpisode: "Untitled episode",
    episode: (number: number) => `Episode ${number}`,
    untitledSeries: "Untitled series",
  },
);

export interface EpisodeOrigin {
  seriesName: string | null;
  onNextStarted?: (details: SeriesDetails, episode: Episode) => void;
}

export function seasonLabel(season: Season) {
  return season.name ?? text().season(season.number);
}

export function episodeLabel({ title, number }: Episode) {
  if (number === null) return title ?? text().untitledEpisode;
  return title
    ? `${text().episode(number)} · ${title}`
    : text().episode(number);
}

export function episodePlayable(
  season: Season,
  episode: Episode,
  origin: EpisodeOrigin,
):
  | (Playable & { watch: Extract<Playable["watch"], { kind: "episode" }> })
  | null {
  if (!episode.extension) return null;
  return {
    title: `${origin.seriesName ?? text().untitledSeries} · ${seasonLabel(season)} · ${episodeLabel(episode)}`,
    type: "series",
    id: episode.id,
    extension: episode.extension,
    textSources: episode.textSources,
    watch: {
      kind: "episode",
      id: episode.id,
      seriesId: episode.seriesId,
      season: episode.season,
      episode: episode.number,
    },
    episodeOrigin: origin,
  };
}
