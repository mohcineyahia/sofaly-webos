import type { Episode, Season, SeriesDetails } from "../api/catalog";
import type { Playable } from "./playback";

export interface EpisodeOrigin {
  seriesName: string | null;
  onNextStarted?: (details: SeriesDetails, episode: Episode) => void;
}

export function seasonLabel(season: Season) {
  return season.name ?? `Saison ${season.number}`;
}

export function episodeLabel({ title, number }: Episode) {
  if (number === null) return title ?? "Épisode sans titre";
  return title ? `Épisode ${number} · ${title}` : `Épisode ${number}`;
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
    title: `${origin.seriesName ?? "Série sans titre"} · ${seasonLabel(season)} · ${episodeLabel(episode)}`,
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
