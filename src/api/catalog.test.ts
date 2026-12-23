import { afterAll, beforeAll, expect, test } from "vitest";
import {
  FAKE_ACCOUNTS,
  startFakeXtream,
  type FakeXtream,
} from "../../scripts/fake-xtream.mjs";
import {
  getSeries,
  getSeriesCategories,
  getSeriesInfo,
  getVodCategories,
  getVodInfo,
  getVodStreams,
  parseCategories,
  parseMovieDetails,
  parseMovies,
  parseSeriesDetails,
  parseSeriesList,
  parseTextSources,
  streamUrl,
  formatSubtitleProbe,
  subtitleProbe,
} from "./catalog";
import { XtreamError } from "./errors";
import type { Account } from "./xtream";

let fake: FakeXtream;
let account: Account;

beforeAll(async () => {
  fake = await startFakeXtream();
  account = { server: fake.origin, ...FAKE_ACCOUNTS.a };
});
afterAll(() => fake.close());

function kindOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(XtreamError);
    return (error as XtreamError).kind;
  }
}

test("the reference MKV supports byte ranges and advertises a readable WebVTT sidecar", async () => {
  const url = streamUrl(account, "movie", "15", "mkv");
  const response = await fetch(url, { headers: { Range: "bytes=0-31" } });
  expect(response.status).toBe(206);
  expect(response.headers.get("content-range")).toMatch(/^bytes 0-31\/\d+$/);
  expect([...new Uint8Array(await response.arrayBuffer()).slice(0, 4)]).toEqual(
    [0x1a, 0x45, 0xdf, 0xa3],
  );
  const details = await getVodInfo(account, "15");
  expect(details.textSources.status).toBe("listed");
  if (details.textSources.status !== "listed")
    throw new Error("Missing synthetic sidecar");
  const text = await fetch(details.textSources.eligible[0].url);
  expect(text.headers.get("access-control-allow-origin")).toBe("*");
  expect(await text.text()).toContain(
    "00:00:10.000 --> 00:00:12.000\nSidecar WebVTT FR 10",
  );
});

test("all six actions return normalized synthetic data from the fake server", async () => {
  const vodCategories = await getVodCategories(account);
  expect(vodCategories.items.map((c) => c.id)).toEqual(["01", "2"]);
  const movies = await getVodStreams(account);
  expect(movies.items.map((m) => m.id)).toEqual(["15", "007"]);
  expect((await getVodStreams(account, "2")).items.map((m) => m.id)).toEqual([
    "007",
  ]);
  const details = await getVodInfo(account, "15");
  expect(details).toMatchObject({
    id: "15",
    durationSeconds: 120,
    extension: "mkv",
  });
  expect(details.textSources).toEqual({
    status: "listed",
    eligible: ["fr", "en"].map((language) => ({
      language,
      format: "vtt",
      url: `${fake.origin}/fixture/${language}.vtt`,
    })),
    ineligible: 0,
  });

  const seriesCategories = await getSeriesCategories(account);
  expect(seriesCategories.items).toEqual([{ id: "10", name: "Séries A" }]);
  const series = await getSeries(account);
  expect(series.items.map((s) => s.id)).toEqual(["2"]);
  const info = await getSeriesInfo(account, "2");
  expect(
    info.seasons.map((s) => [s.number, s.episodes?.length ?? null]),
  ).toEqual([
    [0, 1],
    [1, 2],
    [2, 2],
    [3, 0],
  ]);
  expect(info.seasons[2].episodes?.[1]).toMatchObject({
    id: "222",
    seriesId: "2",
    season: 2,
    number: 2,
  });
});

test("an unknown detail target is invalid, not empty", async () => {
  await expect(getVodInfo(account, "999")).rejects.toMatchObject({
    kind: "invalid",
  });
  await expect(getSeriesInfo(account, "999")).rejects.toMatchObject({
    kind: "invalid",
  });
});

test("categories keep opaque references, merge duplicates and label nothing", () => {
  const result = parseCategories([
    { category_id: "007", category_name: "Agents" },
    { category_id: 7, category_name: "Sept" },
    { category_id: "007" },
    { category_id: "12" },
    { category_name: "Sans référence" },
    "garbage",
  ]);
  expect(result.items).toEqual([
    { id: "007", name: "Agents" },
    { id: "7", name: "Sept" },
    { id: "12", name: null },
  ]);
  expect(result.omitted).toBe(2);
});

test("a complete empty list is empty, while non-lists and all-invalid lists fail", () => {
  expect(parseCategories([])).toEqual({ items: [], omitted: 0 });
  expect(parseMovies([])).toEqual({ items: [], omitted: 0 });
  for (const data of [{}, null, "[]", { user_info: {} }]) {
    expect(kindOf(() => parseMovies(data))).toBe("invalid");
    expect(kindOf(() => parseSeriesList(data))).toBe("invalid");
    expect(kindOf(() => parseCategories(data))).toBe("invalid");
  }
  expect(kindOf(() => parseMovies([{ name: "x" }, 3]))).toBe("invalid");
});

test("movies merge memberships and quarantine conflicting duplicates", () => {
  const result = parseMovies([
    {
      stream_id: "15",
      name: "Commun",
      category_id: "1",
      container_extension: "MKV",
    },
    {
      stream_id: 15,
      category_id: "2",
      stream_icon: "https://img.example.invalid/15.jpg",
    },
    { stream_id: "16", name: "Un", container_extension: "mp4" },
    { stream_id: "16", name: "Autre", container_extension: "mp4" },
    {
      stream_id: "17",
      name: "Sans type",
      category_ids: [3, "4"],
      container_extension: "../x",
    },
    { stream_id: "18", name: "Art", stream_icon: "javascript:alert(1)" },
    { name: "Sans référence" },
  ]);
  expect(result.items).toEqual([
    {
      id: "15",
      name: "Commun",
      categoryIds: ["1", "2"],
      extension: "mkv",
      poster: "https://img.example.invalid/15.jpg",
    },
    {
      id: "17",
      name: "Sans type",
      categoryIds: ["3", "4"],
      extension: null,
      poster: null,
    },
    { id: "18", name: "Art", categoryIds: [], extension: null, poster: null },
  ]);
  expect(result.omitted).toBe(3);
});

test("series references are kept apart from episodes", () => {
  const result = parseSeriesList([
    {
      series_id: "002",
      name: "Série",
      category_id: "10",
      cover: "http://user:pw@img.example.invalid/c.jpg",
    },
    { series_id: 3 },
  ]);
  expect(result.items).toEqual([
    { id: "002", name: "Série", categoryIds: ["10"], poster: null },
    { id: "3", name: null, categoryIds: [], poster: null },
  ]);
});

test("movie details reject another target and need one useful detail", () => {
  expect(
    kindOf(() =>
      parseMovieDetails(
        { movie_data: { stream_id: "16" }, info: { plot: "x" } },
        "15",
      ),
    ),
  ).toBe("conflict");
  expect(
    kindOf(() =>
      parseMovieDetails({ movie_data: { stream_id: "15" }, info: {} }, "15"),
    ),
  ).toBe("invalid");
  expect(kindOf(() => parseMovieDetails([], "15"))).toBe("invalid");
  expect(
    parseMovieDetails({ info: { duration: "00:42:05" } }, "15"),
  ).toMatchObject({
    id: "15",
    durationSeconds: 2525,
    extension: null,
    textSources: { status: "unknown" },
  });
});

test.each([
  [
    "matching sidecar",
    [
      {
        stream_id: "15",
        language: "fr",
        format: "VTT",
        url: "https://s.example.invalid/a.vtt",
      },
    ],
    1,
    0,
  ],
  [
    "different cut",
    [
      {
        stream_id: "15-dc",
        language: "fr",
        format: "srt",
        url: "https://s.example.invalid/b.srt",
      },
    ],
    0,
    1,
  ],
  [
    "filename only",
    [
      {
        language: "fr",
        format: "srt",
        url: "https://s.example.invalid/15.srt",
      },
    ],
    0,
    1,
  ],
  [
    "unusable format",
    [
      {
        stream_id: "15",
        language: "fr",
        format: "ass",
        url: "https://s.example.invalid/c.ass",
      },
    ],
    0,
    1,
  ],
  [
    "unsafe address",
    [
      {
        stream_id: "15",
        language: "fr",
        format: "srt",
        url: "file:///etc/x.srt",
      },
    ],
    0,
    1,
  ],
  [
    "missing language",
    [
      {
        stream_id: "15",
        format: "srt",
        url: "https://s.example.invalid/d.srt",
      },
    ],
    0,
    1,
  ],
])("external text: %s", (_name, subtitles, eligible, ineligible) => {
  const result = parseTextSources({ subtitles }, "15");
  expect(result).toMatchObject({ status: "listed", ineligible });
  expect(result.status === "listed" && result.eligible).toHaveLength(eligible);
});

test("an omitted text field is unknown, not absent", () => {
  expect(parseTextSources({}, "15")).toEqual({ status: "unknown" });
  expect(parseTextSources(undefined, "15")).toEqual({ status: "unknown" });
  expect(parseTextSources({ subtitles: [] }, "15")).toEqual({
    status: "listed",
    eligible: [],
    ineligible: 0,
  });
});

test("series details keep empty and unknown seasons apart and season zero", () => {
  const details = parseSeriesDetails(
    {
      info: { name: "S" },
      seasons: [
        { season_number: 0, name: "Bonus" },
        { season_number: 4, name: "Annoncée" },
        { season_number: 5, episode_count: 0 },
      ],
      episodes: {
        "0": [{ id: "100", episode_num: 1, season: 0 }],
        "1": [
          {
            id: "112",
            episode_num: "2",
            title: "Deux",
            container_extension: "mp4",
          },
          {
            id: "111",
            episode_num: 1,
            info: {
              subtitles: [
                {
                  id: "111",
                  language: "en",
                  format: "srt",
                  url: "https://s.example.invalid/e.srt",
                },
              ],
            },
          },
          { id: "113", season: 2 },
          { title: "Sans référence" },
        ],
        "2": [],
      },
    },
    "9",
  );
  expect(
    details.seasons.map((s) => [
      s.number,
      s.name,
      s.episodes?.map((e) => e.id) ?? null,
    ]),
  ).toEqual([
    [0, "Bonus", ["100"]],
    [1, null, ["111", "112"]],
    [2, null, []],
    [4, "Annoncée", null],
    [5, null, []],
  ]);
  expect(details.seasons[1].episodes?.[0].textSources).toMatchObject({
    status: "listed",
    eligible: [{ language: "en" }],
  });
  expect(details.omittedEpisodes).toBe(2);
});

test("an episode reference in two seasons is dropped as ambiguous", () => {
  const details = parseSeriesDetails(
    { episodes: { "1": [{ id: "5" }, { id: "6" }], "2": [{ id: "5" }] } },
    "9",
  );
  expect(details.seasons.map((s) => s.episodes?.map((e) => e.id))).toEqual([
    ["6"],
  ]);
  expect(details.omittedEpisodes).toBe(2);
});

test("a later season encoded as an object keyed by index keeps its episodes", () => {
  // PHP encodes a list whose indexes do not start at 0 as an object.
  const details = parseSeriesDetails(
    {
      seasons: [{ season_number: 1 }, { season_number: 2 }],
      episodes: {
        "1": [
          { id: "11", episode_num: 1, season: 1 },
          { id: "12", episode_num: 2, season: 1 },
        ],
        "2": {
          "3": { id: "22", episode_num: 2, season: 2 },
          "2": { id: "21", episode_num: 1, season: "2" },
        },
        "3": { "4": { id: "31", episode_num: 1 } },
      },
    },
    "9",
  );
  expect(
    details.seasons.map((s) => [s.number, s.episodes?.map((e) => e.id)]),
  ).toEqual([
    [1, ["11", "12"]],
    [2, ["21", "22"]],
    [3, ["31"]],
  ]);
  expect(details.omittedEpisodes).toBe(0);
});

test("one unusable row drops only itself, whatever the season's shape", () => {
  const details = parseSeriesDetails(
    {
      seasons: [{ season_number: 4 }, { season_number: 5 }],
      episodes: {
        "4": {
          "30": null,
          "31": { id: 401, episode_num: "1", info: null, season: 4 },
          "33": { id: "402", episode_num: 2, info: [], season: "4" },
        },
        "5": [
          { title: "No reference" },
          { id: 501, episode_num: 1, container_extension: null },
        ],
      },
    },
    "9",
  );
  expect(
    details.seasons.map((s) => [s.number, s.episodes?.map((e) => e.id)]),
  ).toEqual([
    [4, ["401", "402"]],
    [5, ["501"]],
  ]);
  expect(details.omittedEpisodes).toBe(2);
});

test("an empty or mixed object group stays unknown, not empty", () => {
  const details = parseSeriesDetails(
    {
      seasons: [{ season_number: 1 }, { season_number: 2 }],
      episodes: { "1": {}, "2": { "0": { id: "21" }, x: "y" } },
    },
    "9",
  );
  expect(details.seasons.map((s) => s.episodes)).toEqual([null, null]);
  expect(details.omittedEpisodes).toBe(2);
});

test("series details accept grouped lists and reject other series or no collections", () => {
  const details = parseSeriesDetails(
    { episodes: [[{ id: "1", season: 1 }], [{ id: "2" }]] },
    "9",
  );
  expect(details.seasons.map((s) => s.number)).toEqual([1]);
  expect(details.omittedEpisodes).toBe(1);
  expect(
    kindOf(() =>
      parseSeriesDetails({ info: { series_id: "8" }, episodes: {} }, "9"),
    ),
  ).toBe("conflict");
  expect(kindOf(() => parseSeriesDetails({ info: { name: "x" } }, "9"))).toBe(
    "invalid",
  );
  expect(kindOf(() => parseSeriesDetails([], "9"))).toBe("invalid");
  expect(parseSeriesDetails({ episodes: {} }, "9").seasons).toEqual([]);
});

test("stream addresses need a safe reference and a known file type", () => {
  const owner = {
    server: "http://example.invalid",
    username: "u s",
    password: "p/w",
  };
  expect(streamUrl(owner, "movie", "007", "MKV")).toBe(
    "http://example.invalid/movie/u%20s/p%2Fw/007.mkv",
  );
  expect(streamUrl(owner, "series", "12", "mp4")).toContain("/series/");
  expect(kindOf(() => streamUrl(owner, "movie", "007", null))).toBe("invalid");
  expect(kindOf(() => streamUrl(owner, "movie", "../x", "mkv"))).toBe(
    "invalid",
  );
});

test("wholly unusable episode collections fail instead of confirming emptiness", () => {
  expect(
    kindOf(() =>
      parseSeriesDetails({ episodes: { "1": [{ title: "x" }] } }, "9"),
    ),
  ).toBe("invalid");
  expect(
    kindOf(() => parseSeriesDetails({ episodes: { invalid: [] } }, "9")),
  ).toBe("invalid");
  const partial = parseSeriesDetails(
    { seasons: [{ season_number: 1 }], episodes: { "1": [{ title: "x" }] } },
    "9",
  );
  expect(partial.seasons).toEqual([{ number: 1, name: null, episodes: null }]);
  expect(partial.omittedEpisodes).toBe(1);
});

test("same-season duplicate episodes merge when compatible and are quarantined otherwise", () => {
  const details = parseSeriesDetails(
    {
      episodes: {
        "1": [
          { id: "4", episode_num: 4 },
          { id: "4", title: "Quatre", container_extension: "mkv" },
          { id: "5", container_extension: "mkv" },
          { id: "5", container_extension: "mp4" },
          { id: "6", episode_num: 6 },
        ],
      },
    },
    "9",
  );
  expect(details.seasons[0].episodes).toEqual([
    expect.objectContaining({
      id: "4",
      number: 4,
      title: "Quatre",
      extension: "mkv",
    }),
    expect.objectContaining({ id: "6" }),
  ]);
  expect(details.omittedEpisodes).toBe(2);
});

test("dotted references are playable like any other reference", () => {
  const owner = {
    server: "http://example.invalid",
    username: "u",
    password: "p",
  };
  expect(streamUrl(owner, "movie", "item.007", "mkv")).toBe(
    "http://example.invalid/movie/u/p/item.007.mkv",
  );
});

test("a row that contradicts its season key quarantines every row of that episode", () => {
  for (const order of [
    [
      ["1", { id: "5", season: 1 }],
      ["2", { id: "5", season: 1 }],
    ],
    [
      ["2", { id: "5", season: 1 }],
      ["1", { id: "5", season: 1 }],
    ],
  ]) {
    const episodes = Object.fromEntries(
      order.map(([key, row]) => [key, [row, { id: `k${String(key)}` }]]),
    );
    const details = parseSeriesDetails({ episodes }, "9");
    const ids = details.seasons
      .flatMap((s) => s.episodes ?? [])
      .map((e) => e.id);
    expect(ids).not.toContain("5");
    expect(details.omittedEpisodes).toBe(2);
  }
});

test("compatible duplicate episodes pool their subtitle sources", () => {
  const source = (language: string) => ({
    id: "4",
    language,
    format: "srt",
    url: `https://s.example.invalid/${language}.srt`,
  });
  const details = parseSeriesDetails(
    {
      episodes: {
        "1": [
          { id: "4", info: { subtitles: [] } },
          { id: "4", info: { subtitles: [source("en"), { id: "4" }] } },
          { id: "4", info: { subtitles: [source("fr"), source("en")] } },
        ],
      },
    },
    "9",
  );
  expect(details.seasons[0].episodes?.[0].textSources).toEqual({
    status: "listed",
    eligible: [
      {
        language: "en",
        format: "srt",
        url: "https://s.example.invalid/en.srt",
      },
      {
        language: "fr",
        format: "srt",
        url: "https://s.example.invalid/fr.srt",
      },
    ],
    ineligible: 1,
  });
});

test("dot-only credentials cannot form a playback address", () => {
  const owner = {
    server: "http://example.invalid/base",
    username: "..",
    password: "p",
  };
  expect(kindOf(() => streamUrl(owner, "movie", "15", "mkv"))).toBe("invalid");
  expect(
    kindOf(() =>
      streamUrl(
        { ...owner, username: "u", password: "." },
        "movie",
        "15",
        "mkv",
      ),
    ),
  ).toBe("invalid");
  expect(
    streamUrl(
      { ...owner, username: "u", password: "..." },
      "movie",
      "15",
      "mkv",
    ),
  ).toBe("http://example.invalid/base/movie/u/.../15.mkv");
});
test("a zero duration is unknown, not a useful detail", () => {
  for (const info of [
    { duration_secs: 0 },
    { duration: "00:00:00" },
    { duration_secs: "0" },
  ]) {
    expect(kindOf(() => parseMovieDetails({ info }, "15"))).toBe("invalid");
  }
});

test("the subtitle probe reports only allowlisted names, never values or other keys", () => {
  const row = {
    id: "secret-ref-77",
    title: "Private Episode Title",
    private_account_name: "user@example.invalid",
    sub: "https://s.example.invalid/x.srt",
    info: {},
  };
  const info = {
    subtitles: [{ url: "https://s.example.invalid/y.vtt" }, {}],
    captions: { a: 1 },
    srt: "",
    "203.0.113.9": "value",
    "Private Title Key": 4,
  };
  const probe = subtitleProbe(row, info, "15");
  expect(probe).toMatchObject({
    row: ["sub"],
    info: ["subtitles", "srt", "captions"],
    others: 6,
  });
  const text = formatSubtitleProbe(probe);
  expect(text).toBe(
    "ligne [sub] · info [subtitles, srt, captions] · autres champs 6 · subtitles entrées 2 [url] · refus référence 2, langue 2, format 2, adresse 1",
  );
  for (const leak of [
    "secret",
    "Private",
    "private_account_name",
    "example",
    "203.0.113.9",
    "https",
  ])
    expect(text).not.toContain(leak);
  expect(formatSubtitleProbe(subtitleProbe(undefined, [], "15"))).toBe(
    "ligne absent · info absent · autres champs 0 · subtitles absent",
  );
  expect(formatSubtitleProbe(subtitleProbe({}, {}, "15"))).toBe(
    "ligne [aucun] · info [aucun] · autres champs 0 · subtitles absent",
  );
});

test.each([
  ["a missing field", {}, "absent"],
  ["an empty list", { subtitles: [] }, "liste vide"],
  ["a null field", { subtitles: null }, "hors liste (null)"],
  ["an empty text field", { subtitles: " " }, "hors liste (texte vide)"],
  ["a false field", { subtitles: false }, "hors liste (booléen)"],
  ["a number field", { subtitles: 77 }, "hors liste (nombre)"],
  ["an empty object", { subtitles: {} }, "hors liste (objet vide)"],
  [
    "a text field that is not an address",
    { subtitles: "Private.srt" },
    "hors liste (texte), entrées 1 (texte 1) [aucun] · refus référence 1, langue 1, format 1, adresse 1",
  ],
  [
    "a text field that is an address",
    { subtitles: "https://s.example.invalid/p.srt" },
    "hors liste (texte), entrées 1 (texte 1) [aucun] · refus référence 1, langue 1, format 1, adresse 0",
  ],
  [
    "an empty list encoded as text",
    { subtitles: "[]" },
    "hors liste (texte JSON liste vide)",
  ],
  [
    "a list encoded as text",
    { subtitles: '[{"lang":"fre","file":"Private.srt","Private Key":1}]' },
    "hors liste (texte JSON liste), entrées 1 [lang, file] +1 autres · refus référence 1, langue 1, format 1, adresse 1",
  ],
  [
    "one entry that is not in a list",
    {
      subtitles: { index: 0, language: "fre", tags: { title: "Private" } },
    },
    "hors liste (objet entrée unique), entrées 1 [index, language, tags] · refus référence 1, langue 0, format 1, adresse 1",
  ],
  [
    "entries keyed by private names",
    {
      subtitles: {
        fre: { url: "https://s.example.invalid/p.srt", format: "srt" },
        "Private Key": [{ file: "Private.srt" }],
        private: "https://s.example.invalid/q.srt",
      },
    },
    "hors liste (objet à clés nommées), entrées 3 (texte 1) [format, url, file] · refus référence 3, langue 3, format 2, adresse 1",
  ],
  [
    "an inventory of embedded tracks",
    {
      subtitles: [
        { index: 0, language: "fre", title: "Private Track" },
        { index: 1, language: null, title: null, "Private Key": 1 },
      ],
    },
    "entrées 2 [index, language, title] +1 autres · refus référence 2, langue 1, format 2, adresse 2",
  ],
  [
    "files named by their own id, without a format",
    {
      subtitles: [
        { id: "77", language: "fr", url: "https://s.example.invalid/p.srt" },
      ],
    },
    "entrées 1 [id, language, url] · refus référence 1, langue 0, format 1, adresse 0",
  ],
  [
    "plain text entries, one of them an address",
    { subtitles: ["https://s.example.invalid/p.srt", "Private", 3] },
    "entrées 3 (texte 2) [aucun] · refus référence 3, langue 3, format 3, adresse 2",
  ],
  [
    "a list encoded as an index-keyed object",
    { subtitles: { "1": { lang: "fr", file: "Private.srt" } } },
    "hors liste (objet indexé), entrées 1 [lang, file] · refus référence 1, langue 1, format 1, adresse 1",
  ],
])("the subtitle probe describes %s without its values", (_name, row, text) => {
  const line = formatSubtitleProbe(subtitleProbe(row, undefined, "15"));
  expect(line.split(" · subtitles ")[1]).toBe(text);
  expect(line).not.toMatch(/private|example|fre|77/i);
});

test("movie details and duplicate episode rows carry a merged subtitle probe", () => {
  expect(
    parseMovieDetails(
      { info: { name: "M", sub_url: "x" }, movie_data: { stream_id: "15" } },
      "15",
    ).subtitleProbe,
  ).toMatchObject({ row: [], info: ["sub_url"], others: 2 });
  const details = parseSeriesDetails(
    {
      info: { series_id: "9" },
      episodes: {
        "1": [
          { id: "40", season: 1, subtitles: [] },
          { id: "40", season: 1, subtitles: null },
          { id: "40", season: 1, subtitles: false },
          {
            id: "40",
            season: 1,
            subtitles: [{ index: 0 }],
            info: { vtt: [], subtitles: [{ stream_id: "40", lang: "fr" }] },
          },
        ],
      },
    },
    "9",
  );
  expect(details.seasons[0].episodes?.[0].subtitleProbe).toEqual({
    row: ["subtitles"],
    info: ["subtitles", "vtt"],
    others: 3,
    subtitles: {
      list: true,
      forms: ["null", "booléen"],
      entries: 2,
      texts: 0,
      keys: ["index", "stream_id", "lang"],
      others: 0,
      refused: { item: 1, language: 2, format: 2, url: 2 },
    },
  });
});

test("an episode row's subtitles list passes the same checks as its info list", () => {
  const details = parseSeriesDetails(
    {
      info: { series_id: "9" },
      episodes: {
        "1": [
          {
            id: "40",
            season: 1,
            subtitles: [
              {
                id: "40",
                language: "fr",
                format: "srt",
                url: "http://s.test/a.srt",
              },
              {
                id: "41",
                language: "fr",
                format: "srt",
                url: "http://s.test/b.srt",
              },
              {
                id: "40",
                language: "en",
                format: "ass",
                url: "http://s.test/c.ass",
              },
              { id: "40", format: "vtt", url: "http://s.test/d.vtt" },
              { id: "40", language: "fr", format: "vtt", url: "file:///e.vtt" },
              "f.srt",
            ],
            info: {
              subtitles: [
                {
                  id: "40",
                  language: "fr",
                  format: "srt",
                  url: "http://s.test/a.srt",
                },
              ],
            },
          },
          { id: "50", season: 1, subtitles: "not a list" },
        ],
      },
    },
    "9",
  );
  const [first, second] = details.seasons[0].episodes ?? [];
  expect(first.textSources).toEqual({
    status: "listed",
    eligible: [{ language: "fr", format: "srt", url: "http://s.test/a.srt" }],
    ineligible: 5,
  });
  expect(second.textSources).toEqual({ status: "unknown" });
});
