// Synthetic Xtream server for tests and PC development. It serves only invented data for
// invented accounts and listens on the loopback interface; it is never a real provider.
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { pathToFileURL, URL } from "node:url";
import {
  showcaseArt,
  showcaseCatalog,
  showcaseEpisodes,
  showcaseMovieInfo,
  showcaseSeriesInfo,
} from "./fake-showcase.mjs";

export const FAKE_ACCOUNTS = Object.freeze({
  a: Object.freeze({ username: "synthetic-a", password: "fake-pass-a" }),
  b: Object.freeze({ username: "synthetic-b", password: "fake-pass-b" }),
  large: Object.freeze({
    username: "synthetic-large",
    password: "fake-pass-l",
  }),
  showcase: Object.freeze({
    username: "synthetic-showcase",
    password: "fake-pass-s",
  }),
});

function catalogA() {
  return {
    get_vod_categories: [
      { category_id: "01", category_name: "Films A", parent_id: 0 },
      { category_id: "2", category_name: "Documentaires A", parent_id: 0 },
    ],
    get_vod_streams: [
      {
        num: 1,
        stream_id: 15,
        name: "Titre commun",
        category_id: "01",
        container_extension: "mkv",
      },
      {
        num: 2,
        stream_id: "007",
        name: "Agent A",
        category_id: "2",
        container_extension: "mp4",
      },
    ],
    get_series_categories: [
      { category_id: "10", category_name: "Séries A", parent_id: 0 },
    ],
    get_series: [{ num: 1, series_id: 2, name: "Série A", category_id: "10" }],
  };
}

function catalogB() {
  return {
    get_vod_categories: [
      { category_id: "5", category_name: "Films B", parent_id: 0 },
    ],
    get_vod_streams: [
      {
        num: 1,
        stream_id: 15,
        name: "Titre commun",
        category_id: "5",
        container_extension: "mp4",
      },
    ],
    get_series_categories: [
      { category_id: "11", category_name: "Séries B", parent_id: 0 },
    ],
    get_series: [{ num: 1, series_id: 3, name: "Série B", category_id: "11" }],
  };
}

function catalogLarge() {
  const categories = Array.from({ length: 30 }, (_, i) => ({
    category_id: String(i + 1),
    category_name: `Catégorie ${i + 1}`,
    parent_id: 0,
  }));
  const streams = Array.from({ length: 3001 }, (_, i) => ({
    num: i + 1,
    stream_id: i + 1,
    name: `Film synthétique ${i + 1}`,
    category_id: String((i % 30) + 1),
    container_extension: "mp4",
  }));
  return {
    get_vod_categories: categories,
    get_vod_streams: streams,
    get_series_categories: [],
    get_series: [],
  };
}

const CATALOGS = {
  "synthetic-a": catalogA,
  "synthetic-b": catalogB,
  "synthetic-large": catalogLarge,
  "synthetic-showcase": showcaseCatalog,
};

function accountFor(username, password) {
  return Object.values(FAKE_ACCOUNTS).find(
    (account) => account.username === username && account.password === password,
  );
}

function payload(query, origin) {
  const account = accountFor(query.get("username"), query.get("password"));
  if (!account) return { user_info: { auth: 0 } };
  const action = query.get("action");
  const catalog = CATALOGS[account.username](origin);
  if (action === "get_vod_streams" || action === "get_series") {
    const items = catalog[action];
    const category = query.get("category_id");
    return category
      ? items.filter((item) => item.category_id === category)
      : items;
  }
  if (action === "get_vod_info") {
    const movie = catalog.get_vod_streams.find(
      (item) => String(item.stream_id) === query.get("vod_id"),
    );
    if (!movie) return [];
    return showcaseMovieInfo(movie, origin) ?? movieInfo(movie, origin);
  }
  if (action === "get_series_info") {
    const series = catalog.get_series.find(
      (item) => String(item.series_id) === query.get("series_id"),
    );
    if (!series) return [];
    return showcaseSeriesInfo(series, origin) ?? seriesInfo(series);
  }
  return catalog[action] ?? [];
}

function movieInfo(movie, origin) {
  return {
    info: {
      plot: `Résumé synthétique de ${movie.name}.`,
      duration_secs: movie.container_extension === "mkv" ? 120 : 6,
      subtitles:
        movie.container_extension === "mkv"
          ? ["fr", "en"].map((language) => ({
              stream_id: movie.stream_id,
              language,
              format: "vtt",
              url: `${origin}/fixture/${language}.vtt`,
            }))
          : [],
    },
    movie_data: {
      stream_id: movie.stream_id,
      name: movie.name,
      container_extension: movie.container_extension,
    },
  };
}

function seriesInfo(series) {
  const episode = (id, season, number) => ({
    id: String(id),
    episode_num: number,
    title: `${series.name} S${season}E${number}`,
    season,
    container_extension: "mkv",
    info: {},
  });
  return {
    info: { name: series.name, plot: "Série synthétique." },
    seasons: [
      { season_number: 0, name: "Bonus" },
      { season_number: 1, name: "Saison 1" },
      { season_number: 2, name: "Saison 2", episode_count: 2 },
      { season_number: 3, name: "Saison 3", episode_count: 0 },
    ],
    episodes: {
      0: [episode(`${series.series_id}00`, 0, 1)],
      1: [
        episode(`${series.series_id}11`, 1, 1),
        episode(`${series.series_id}12`, 1, 2),
      ],
      2: [
        episode(`${series.series_id}21`, 2, 1),
        episode(`${series.series_id}22`, 2, 2),
      ],
      3: [],
    },
  };
}

const MEDIA = join(import.meta.dirname, "..", "public", "media");

function sample(path) {
  const text = /^\/fixture\/(fr|en)\.(vtt|srt)$/.exec(path);
  if (text)
    return [
      join(MEDIA, "player", `${text[1]}.${text[2]}`),
      `${text[2] === "vtt" ? "text/vtt" : "text/plain"}; charset=utf-8`,
    ];
  const stream =
    /^\/(movie|series)\/([^/]+)\/([^/]+)\/([0-9]+)\.(mkv|mp4)$/.exec(path);
  if (!stream) return null;
  const [, type, user, pass, id, extension] = stream;
  const account = accountFor(user, pass);
  if (!account) return null;
  const catalog = CATALOGS[account.username]("");
  const available =
    type === "movie"
      ? catalog.get_vod_streams.some(
          (movie) =>
            String(movie.stream_id) === id &&
            movie.container_extension === extension,
        )
      : catalog.get_series.some((series) =>
          Object.values(showcaseEpisodes(series) ?? seriesInfo(series).episodes)
            .flat()
            .some(
              (episode) =>
                episode.id === id && episode.container_extension === extension,
            ),
        );
  if (!available) return null;
  return extension === "mp4"
    ? [join(MEDIA, "tracks.mp4"), "video/mp4"]
    : [join(MEDIA, "player", "reference.mkv"), "video/x-matroska"];
}

function serveSample(request, response, file, contentType) {
  const size = statSync(file, { throwIfNoEntry: false })?.size;
  if (!size) {
    response.writeHead(404).end();
    return;
  }
  const headers = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*",
  };
  let start = 0;
  let end = size - 1;
  const range = request.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2]) {
      start = Math.max(0, size - Number(match[2]));
    } else start = size;
    if (start > end) {
      response
        .writeHead(416, { ...headers, "Content-Range": `bytes */${size}` })
        .end();
      return;
    }
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  response.writeHead(range ? 206 : 200, {
    ...headers,
    "Content-Length": end - start + 1,
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  const body = createReadStream(file, { start, end });
  body.on("error", () => response.destroy());
  response.on("close", () => body.destroy());
  body.pipe(response);
}

/**
 * Starts on loopback unless LAN delivery of synthetic fixtures is explicitly enabled.
 * `override(action, behavior)` replaces the next replies
 * for an action with `{ status, body, raw, delayMs }` so tests can simulate partial, invalid,
 * delayed and refused responses. A callback can select a reply by category ID.
 * `override()` restores normal behavior.
 */
export function startFakeXtream({ port = 0, lan = false } = {}) {
  const overrides = new Map();
  const received = new Map();
  const sockets = new Set();
  const server = createServer((request, response) => {
    let url;
    try {
      url = new URL(request.url ?? "/", "http://fake.invalid");
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (url.pathname !== "/player_api.php") {
      const artwork = request.method === "GET" && showcaseArt(url.pathname);
      if (artwork) {
        response.writeHead(200, {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
        });
        response.end(artwork);
        return;
      }
      const fixture = sample(url.pathname);
      if (fixture && (request.method === "GET" || request.method === "HEAD"))
        serveSample(request, response, ...fixture);
      else response.writeHead(404).end();
      return;
    }
    const action = url.searchParams.get("action") ?? "";
    received.set(action, (received.get(action) ?? 0) + 1);
    const configured = overrides.get(action);
    const behavior =
      (typeof configured === "function"
        ? configured(url.searchParams.get("category_id"))
        : configured) ?? {};
    const send = () => {
      if (response.destroyed) return;
      const body =
        behavior.raw ??
        JSON.stringify(
          behavior.body !== undefined
            ? behavior.body
            : payload(
                url.searchParams,
                `http://${request.socket.localAddress}:${request.socket.localPort}`,
              ),
        );
      response.writeHead(behavior.status ?? 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
      });
      response.end(body);
    };
    if (behavior.delayMs) {
      const timer = setTimeout(send, behavior.delayMs);
      response.on("close", () => clearTimeout(timer));
    } else {
      send();
    }
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, lan ? "0.0.0.0" : "127.0.0.1", () => {
      const { port: actual } = server.address();
      resolve({
        origin: `http://127.0.0.1:${actual}`,
        override(action, behavior) {
          if (action === undefined) overrides.clear();
          else overrides.set(action, behavior);
        },
        received(action) {
          return received.get(action) ?? 0;
        },
        close() {
          for (const socket of sockets) socket.destroy();
          return new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [port = "8787", mode, ...extra] = process.argv.slice(2);
  if (
    !/^\d+$/.test(port) ||
    (mode !== undefined && mode !== "--lan") ||
    extra.length
  )
    throw new Error("Usage: node scripts/fake-xtream.mjs [port] [--lan]");
  const fake = await startFakeXtream({
    port: Number(port),
    lan: mode === "--lan",
  });
  process.stdout.write(
    `Fake Xtream server: ${fake.origin} (synthetic accounts only${mode ? ", LAN enabled" : ""})\n`,
  );
}
