import { afterAll, beforeAll, expect, test } from "vitest";
import { FAKE_ACCOUNTS, startFakeXtream } from "./fake-xtream.mjs";

const { fetch } = globalThis;

let fake;
beforeAll(async () => {
  fake = await startFakeXtream();
});
afterAll(() => fake.close());

async function call(action, extra = "") {
  const { username, password } = FAKE_ACCOUNTS.showcase;
  const response = await fetch(
    `${fake.origin}/player_api.php?username=${username}&password=${password}&action=${action}${extra}`,
  );
  return response.json();
}

test("the showcase account lists titles with served artwork and playable details", async () => {
  const movies = await call("get_vod_streams");
  const series = await call("get_series");
  expect(movies.length).toBeGreaterThan(20);
  expect(series.length).toBeGreaterThan(8);

  const poster = await fetch(movies[0].stream_icon);
  expect(poster.headers.get("content-type")).toContain("image/svg+xml");
  expect(await poster.text()).toMatch(/^<svg[^>]+viewBox="0 0 400 600"/);

  const info = await call("get_vod_info", `&vod_id=${movies[0].stream_id}`);
  expect(info.movie_data.name).toBe(movies[0].name);
  const backdrop = await fetch(info.info.backdrop_path[0]);
  expect(await backdrop.text()).toMatch(/viewBox="0 0 1920 1080"/);

  const seasons = await call(
    "get_series_info",
    `&series_id=${series[0].series_id}`,
  );
  const episode = seasons.episodes[1][0];
  const { username, password } = FAKE_ACCOUNTS.showcase;
  const stream = await fetch(
    `${fake.origin}/series/${username}/${password}/${episode.id}.mkv`,
    { method: "HEAD" },
  );
  expect(stream.status).toBe(200);
});

test("artwork exists only for showcase titles", async () => {
  const missing = await fetch(`${fake.origin}/art/poster/movie-15.svg`);
  expect(missing.status).toBe(404);
});
