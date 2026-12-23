// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Series } from "../api/catalog";
import { detailFixture, expectFocus, openFromPoster } from "./detail-fixture";
import { mkvTest } from "./mkv-test";
import { playback, type Playable } from "./playback";
import { seriesDetail } from "./series";

const file = readFileSync("public/media/player/reference.mkv");
const episode: Playable = {
  title: "Episode",
  type: "series",
  id: "222",
  extension: "mkv",
  textSources: { status: "unknown" },
};
const VIDEO = "3 · Lancer la vidéo, puis ouvrir Sous-titres";
const STEP_3 = "Test MKV : lire pendant la lecture";

let fixture: Awaited<ReturnType<typeof detailFixture>>;
beforeEach(async () => (fixture = await detailFixture()));
afterEach(async () => {
  while (fixture.app.stack.depth > 1) fixture.app.stack.pop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await fixture.fake.close();
});

const focused = () => document.activeElement?.textContent;
const text = () => fixture.app.stack.top?.element.textContent;
const press = (key: Parameters<typeof fixture.app.stack.handleKey>[0]) =>
  fixture.app.stack.handleKey(key);

function stubFile(refuseFrom = Infinity) {
  const request = vi.fn(async (_url: string, init: RequestInit) => {
    if (request.mock.calls.length >= refuseFrom)
      return new Response("busy", { status: 403 });
    const range = /(\d+)-(\d+)/.exec(new Headers(init.headers).get("range")!)!;
    const part = file.subarray(Number(range[1]), Number(range[2]) + 1);
    return new Response(new Uint8Array(part), { status: 206 });
  });
  vi.stubGlobal("fetch", request);
  return request;
}

function open(item = episode) {
  const { app } = fixture;
  if (!app.stack.depth) openRoot();
  app.stack.push(mkvTest(app, item));
}

function openRoot() {
  fixture.app.stack.push({
    element: document.createElement("section"),
    show() {},
    handleKey: () => false,
  });
}

/** Runs the steps before the video, then plays it with the Subtitles panel open. */
async function openVideo(watched = true) {
  if (watched) {
    open();
    press("ok");
    await expectFocus("2 · Lire l’index");
    press("ok");
    await expectFocus(VIDEO);
  } else openRoot();
  vi.useFakeTimers();
  if (watched) press("ok");
  else fixture.app.stack.push(playback(fixture.app, episode));
  const video = fixture.app.stack.top!.element.querySelector("video")!;
  const audio = [{ language: "fr", label: "FR", enabled: true, kind: "main" }];
  let paused = true;
  let time = 0;
  Object.defineProperties(video, {
    audioTracks: { get: () => audio },
    textTracks: { get: () => [] },
    readyState: { get: () => 1 },
    paused: { get: () => paused },
    duration: { get: () => 1400 },
    currentTime: { get: () => time },
  });
  vi.spyOn(video, "play").mockImplementation(async () => {
    paused = false;
    video.dispatchEvent(new Event("playing"));
  });
  vi.spyOn(video, "pause").mockImplementation(() => {
    paused = true;
    video.dispatchEvent(new Event("pause"));
  });
  video.dispatchEvent(new Event("loadedmetadata"));
  await vi.advanceTimersByTimeAsync(50);
  press("green");
  return {
    video,
    async play(seconds: number) {
      for (let i = 0; i < seconds; i++) {
        time++;
        video.dispatchEvent(new Event("timeupdate"));
        await vi.advanceTimersByTimeAsync(1000);
      }
    },
  };
}

function focusStep3() {
  while (focused() !== STEP_3 && press("down"));
  expect(focused()).toBe(STEP_3);
}

test("Blue on an MKV episode opens the test, which sends one request per press", async () => {
  const { app } = fixture;
  const series: Series = {
    id: "2",
    name: "Série A",
    categoryIds: [],
    poster: null,
  };
  const detail = seriesDetail(app, series);
  openFromPoster(app, detail);
  await expectFocus("Bonus");
  expect(press("blue")).toBe(false);
  press("right");
  press("right");
  press("ok");
  const selected = document.activeElement;
  const cue = detail.element.querySelector<HTMLElement>(".detail-summary-cue")!;
  expect([cue.hidden, cue.textContent]).toEqual([false, "Bleu : test MKV"]);
  const request = stubFile();
  press("blue");
  expect(focused()).toBe("1 · Lire le début du fichier");
  expect(request).not.toHaveBeenCalled();
  press("ok");
  press("ok");
  await expectFocus("2 · Lire l’index");
  expect(request).toHaveBeenCalledOnce();
  expect(text()).toContain("codec FR SRT · index annoncé oui");
  press("ok");
  await expectFocus(VIDEO);
  expect(request).toHaveBeenCalledTimes(2);
  expect(text()).toContain("2 · Index : réponse partielle oui · index oui");
  expect(text()).not.toMatch(/http|222|secret/);
  press("back");
  expect(document.activeElement).toBe(selected);
  press("blue");
  expect(focused()).toBe(VIDEO);
  expect(request).toHaveBeenCalledTimes(2);
});

test("a refusal ends the test for every title", async () => {
  const request = stubFile(1);
  open();
  press("ok");
  await expectFocus("Retour");
  expect(text()).toContain("réponse partielle refusée (4xx)");
  expect(text()).toContain("Test arrêté");
  press("back");
  open({ ...episode, id: "221" });
  expect(focused()).toBe("Retour");
  expect(request).toHaveBeenCalledOnce();
});

test("leaving during a request cancels it without counting as a refusal", async () => {
  let signal: AbortSignal | null | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_, reject) => {
          signal = init.signal;
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    ),
  );
  open();
  press("ok");
  expect(focused()).toBe("Requête en cours…");
  press("back");
  await vi.waitFor(() => expect(signal?.aborted).toBe(true));
  open();
  expect(focused()).toBe("1 · Lire le début du fichier");
});

test("ordinary playback never offers the test", async () => {
  await openVideo(false);
  while (press("down"));
  expect(focused()).toBe("Retour");
  expect(text()).not.toContain("Test MKV");
});

test("step 3 reads once and confirms that the video kept playing", async () => {
  const request = stubFile();
  const { play } = await openVideo();
  focusStep3();
  press("ok");
  expect(text()).toContain("vidéo interrompue : surveillance 60 s…");
  expect(text()).not.toContain(STEP_3);
  await play(61);
  expect(text()).toContain(
    "étape 3 : réponse partielle oui · vidéo interrompue non",
  );
  expect(request).toHaveBeenCalledTimes(3);
  press("back");
  press("back");
  press("back");
  expect(focused()).toBe("Retour");
  expect(text()).toContain(
    "3 · Pendant la lecture : réponse partielle oui · vidéo interrompue non",
  );
});

test.each([
  [
    "a player error",
    (video: HTMLVideoElement) => video.dispatchEvent(new Event("error")),
    "oui",
    true,
  ],
  [
    "an end long before the real one",
    (video: HTMLVideoElement) => video.dispatchEvent(new Event("ended")),
    "oui",
    true,
  ],
  [
    "a pause by the viewer",
    () => {
      press("back");
      press("left");
      press("left");
      press("left");
      expect(focused()).toBe("Pause");
      press("ok");
    },
    "inconnu",
    false,
  ],
])("step 3 after %s", async (_, act, cut, stopped) => {
  stubFile();
  const { video, play } = await openVideo();
  focusStep3();
  press("ok");
  await play(5);
  act(video);
  await play(61);
  while (!text()?.includes("1 · Début du fichier")) press("back");
  expect(text()).toContain(`vidéo interrompue ${cut}`);
  expect(text()?.includes("Test arrêté")).toBe(stopped);
});

test("a cut after the watched minute is still reported", async () => {
  stubFile();
  const { video, play } = await openVideo();
  focusStep3();
  press("ok");
  await play(90);
  video.dispatchEvent(new Event("error"));
  press("down");
  press("ok");
  expect(text()).toContain("vidéo interrompue oui, après plus de 60 s");
});
