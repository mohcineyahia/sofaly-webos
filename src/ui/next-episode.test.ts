import { expect, test } from "vitest";
import { parseSeriesDetails } from "../api/catalog";
import { nextEpisode, type EpisodeId } from "./next-episode";

const first: EpisodeId = {
  kind: "episode",
  id: "11",
  seriesId: "1",
  season: 1,
  episode: 1,
};

function episode(season: number, number: number, extension = "mkv") {
  return {
    id: `${season}${number}`,
    season,
    episode_num: number,
    container_extension: extension,
  };
}

test("numeric order excludes specials and skips an explicitly empty season", () => {
  const details = parseSeriesDetails(
    {
      seasons: [
        { season_number: 3, episode_count: 2 },
        { season_number: 2, episode_count: 0 },
      ],
      episodes: {
        3: [episode(3, 2), episode(3, 1)],
        1: [episode(1, 1), episode(1, 0)],
        0: [episode(0, 1)],
      },
    },
    "1",
  );
  expect(nextEpisode(details, first, null)).toMatchObject({
    kind: "next",
    episode: { id: "31" },
  });
  expect(nextEpisode(details, { ...first, id: "01", season: 0 }, null)).toEqual(
    { kind: "none" },
  );
});

test.each([
  { failure: "a season gap", seasons: [], later: { 3: [episode(3, 1)] } },
  {
    failure: "an unknown season",
    seasons: [{ season_number: 2 }],
    later: { 3: [episode(3, 1)] },
  },
  {
    failure: "a missing first episode",
    seasons: [],
    later: { 2: [episode(2, 2)] },
  },
  {
    failure: "duplicate ordinals",
    seasons: [],
    later: { 2: [episode(2, 1), { ...episode(2, 1), id: "99" }] },
  },
  {
    failure: "a count that contradicts the list",
    seasons: [{ season_number: 1, episode_count: 2 }],
    later: { 2: [episode(2, 1)] },
  },
  {
    failure: "an unavailable episode",
    seasons: [],
    later: { 2: [episode(2, 1, "")] },
  },
])(
  "stops at $failure instead of guessing a successor",
  ({ seasons, later }) => {
    const details = parseSeriesDetails(
      { seasons, episodes: { 1: [episode(1, 1)], ...later } },
      "1",
    );
    expect(nextEpisode(details, first, null)).toEqual({ kind: "uncertain" });
  },
);
