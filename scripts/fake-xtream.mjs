// Synthetic Xtream server for tests and PC development. It serves only invented data for
// invented accounts and listens on the loopback interface; it is never a real provider.
import { createServer } from "node:http";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { pathToFileURL, URL } from "node:url";

export const FAKE_ACCOUNTS = Object.freeze({
  a: Object.freeze({ username: "synthetic-a", password: "fake-pass-a" }),
  b: Object.freeze({ username: "synthetic-b", password: "fake-pass-b" }),
  large: Object.freeze({
    username: "synthetic-large",
    password: "fake-pass-l",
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
};

function accountFor(username, password) {
  return Object.values(FAKE_ACCOUNTS).find(
    (account) => account.username === username && account.password === password,
  );
}

function payload(query) {
  const account = accountFor(query.get("username"), query.get("password"));
  if (!account) return { user_info: { auth: 0 } };
  const action = query.get("action");
  const catalog = CATALOGS[account.username]();
  if (action === "get_vod_streams" || action === "get_series") {
    const items = catalog[action];
    const category = query.get("category_id");
    return category
      ? items.filter((item) => item.category_id === category)
      : items;
  }
  return catalog[action] ?? [];
}

/**
 * Starts the fake server on 127.0.0.1. `override(action, behavior)` replaces the next replies
 * for an action with `{ status, body, raw, delayMs }` so tests can simulate partial, invalid,
 * delayed and refused responses; `override()` restores normal behavior.
 */
export function startFakeXtream({ port = 0 } = {}) {
  const overrides = new Map();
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
      response.writeHead(404).end();
      return;
    }
    const action = url.searchParams.get("action") ?? "";
    const behavior = overrides.get(action) ?? {};
    const send = () => {
      if (response.destroyed) return;
      const body =
        behavior.raw ??
        JSON.stringify(
          behavior.body !== undefined
            ? behavior.body
            : payload(url.searchParams),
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
    server.listen(port, "127.0.0.1", () => {
      const { port: actual } = server.address();
      resolve({
        origin: `http://127.0.0.1:${actual}`,
        override(action, behavior) {
          if (action === undefined) overrides.clear();
          else overrides.set(action, behavior);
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
  const fake = await startFakeXtream({ port: Number(process.argv[2] ?? 8787) });
  process.stdout.write(
    `Fake Xtream server: ${fake.origin} (synthetic accounts only)\n`,
  );
}
