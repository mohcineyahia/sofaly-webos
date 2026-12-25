// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { TextSources } from "../api/catalog";
import { XtreamError } from "../api/errors";
import { mkvFile, serveMkv, track as mkvTrack } from "../player/mkv-fixture";
import { type AudioTrack } from "../player/tracks";
import { scopeKey } from "../store/account";
import { saveLanguages, type Languages } from "../store/languages";
import { readTrackIntent, saveTrackIntent } from "../store/track-preferences";
import {
  readWatchEntry,
  saveWatchProgress,
  type WatchSample,
} from "../store/watch-history";
import { PERSONAL_CHANGED } from "./app";
import { detailFixture, testLayer } from "./detail-fixture";
import { setLocale } from "./i18n";
import { seriesDetail } from "./series";
import { playback, type Playable } from "./playback";

let fixture: Awaited<ReturnType<typeof detailFixture>>;
const watch = { kind: "movie", id: "15" } as const;

beforeEach(async () => {
  fixture = await detailFixture();
  vi.useFakeTimers();
});

afterEach(async () => {
  while (fixture.app.stack.depth > 1) fixture.app.stack.pop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await fixture.fake.close();
});

function track(language: string, label: string, enabled = false): AudioTrack {
  return { language, label, enabled, kind: "main" };
}

function notifying<T>(list: T[]) {
  const events = new EventTarget();
  return Object.assign(list, {
    addEventListener: events.addEventListener.bind(events),
    dispatch: (type: string) => events.dispatchEvent(new Event(type)),
  });
}

function stubMedia(
  video: HTMLVideoElement,
  tracks: AudioTrack[],
  embedded: TextTrack[] = [],
) {
  let paused = true;
  let time = 0;
  Object.defineProperties(video, {
    audioTracks: { get: () => tracks },
    textTracks: { get: () => embedded },
    readyState: { get: () => 1 },
    paused: { get: () => paused },
    currentTime: {
      configurable: true,
      get: () => time,
      set: (value: number) => {
        time = value;
      },
    },
    seekable: {
      configurable: true,
      get: () => ({ length: 1, start: () => 0, end: () => 120 }),
    },
  });
  const play = vi.spyOn(video, "play").mockImplementation(async () => {
    paused = false;
    video.dispatchEvent(new Event("playing"));
  });
  const pause = vi.spyOn(video, "pause").mockImplementation(() => {
    paused = true;
    video.dispatchEvent(new Event("pause"));
  });
  return {
    play,
    pause,
    setPaused(value: boolean) {
      paused = value;
    },
    seeked(time: number) {
      video.currentTime = time;
      video.dispatchEvent(new Event("seeked"));
    },
  };
}

function mounted(
  tracks: AudioTrack[],
  prefs: Languages = { audio: "fr", subtitles: "off" },
  {
    embedded = [],
    textSources = { status: "unknown" },
    resume,
    remember = false,
    item = {},
  }: {
    embedded?: TextTrack[];
    textSources?: TextSources;
    resume?: WatchSample;
    remember?: boolean;
    item?: Partial<Playable>;
  } = {},
) {
  const { app } = fixture;
  saveLanguages(app.storage, app.account!.scope, prefs);
  app.stack.push(testLayer("Lire"));
  const screen = playback(app, {
    title: "Test MKV",
    type: "movie",
    id: "15",
    extension: "mkv",
    textSources,
    watch: remember ? watch : undefined,
    resume,
    ...item,
  });
  const video = screen.element.querySelector("video")!;
  const media = stubMedia(video, tracks, embedded);
  app.stack.push(screen);
  video.dispatchEvent(new Event("loadedmetadata"));
  return {
    app,
    screen,
    video,
    ...media,
    press: app.stack.handleKey.bind(app.stack),
    caption: () =>
      screen.element.querySelector<HTMLParagraphElement>(".player-caption")!,
  };
}

function saved() {
  const { app } = fixture;
  return readWatchEntry(app.storage, app.account!.scope, watch);
}

function seriesPlayback(
  season = 1,
  episode = 2,
  prefs?: Languages,
  text: TextTrack[] = [],
) {
  const id = `2${season}${episode}`;
  const watched = {
    kind: "episode",
    id,
    seriesId: "2",
    season,
    episode,
  } as const;
  const session = mounted([track("fr", "FR")], prefs, {
    embedded: text,
    item: {
      type: "series",
      id,
      watch: watched,
      episodeOrigin: { seriesName: "Série A" },
    },
  });
  Object.defineProperty(session.video, "duration", { value: 120 });
  return { ...session, watched };
}

const upcoming = {
  kind: "episode",
  id: "221",
  seriesId: "2",
  season: 2,
  episode: 1,
} as const;

function playNotice() {
  return document.querySelector(".player:not([hidden]) .player-opening")
    ?.textContent;
}

async function endEpisode(video: HTMLVideoElement) {
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 120;
  video.dispatchEvent(new Event("ended"));
}

test("at natural end the countdown crosses the season in exactly 10 s and carries confirmed tracks", async () => {
  const { app } = fixture;
  const series = seriesDetail(app, {
    id: "2",
    name: "Série A",
    categoryIds: [],
    poster: null,
  });
  app.stack.push(testLayer("Affiche"));
  app.stack.push(series);
  await vi.waitFor(() => expect(focused()).toBe("Bonus"));
  const press = app.stack.handleKey.bind(app.stack);
  saveLanguages(app.storage, app.account!.scope, {
    audio: "fr",
    subtitles: "fr",
  });
  press("right");
  press("ok");
  press("down");
  press("ok");
  const first = app.stack.top!.element.querySelector("video")!;
  stubMedia(first, [track("en", "EN")], [embedded("en", "First")]);
  Object.defineProperty(first, "duration", { value: 120 });
  first.dispatchEvent(new Event("loadedmetadata"));
  await vi.advanceTimersByTimeAsync(50);
  press("green");
  press("down");
  press("ok");
  press("back");
  first.currentTime = 119;
  first.dispatchEvent(new Event("timeupdate"));
  expect(playNotice()).not.toContain("Épisode suivant");
  const lookup = vi.spyOn(app.library(), "seriesDetails");
  await endEpisode(first);
  expect(lookup).toHaveBeenCalledOnce();
  await lookup.mock.results[0].value;
  await vi.advanceTimersByTimeAsync(0);
  expect(playNotice()).toContain("Dans 10 s");
  expect(focused()).toBe("Annuler");
  expect(playNotice()).toContain("Série A S2E1");
  expect(
    readWatchEntry(app.storage, app.account!.scope, {
      ...upcoming,
      id: "212",
      season: 1,
      episode: 2,
    })?.watched,
  ).toBe(true);
  await vi.advanceTimersByTimeAsync(9_999);
  expect(playNotice()).toContain("Dans 1 s");
  expect(app.stack.top?.element.querySelector("video")).toBe(first);
  await vi.advanceTimersByTimeAsync(1);
  await vi.waitFor(() =>
    expect(app.stack.top?.element.querySelector("video")).not.toBe(first),
  );
  const next = app.stack.top!.element.querySelector("video")!;
  expect(next.src).toMatch(/\/221\.mkv$/);
  const fr = track("fr", "FR");
  const en = track("eng", "EN");
  const media = stubMedia(
    next,
    [fr, en],
    [embedded("fr", "Default"), embedded("en", "Carried")],
  );
  next.dispatchEvent(new Event("loadedmetadata"));
  await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
  expect(en.enabled).toBe(true);
  expect(fr.enabled).toBe(false);
  media.seeked(10);
  expect(
    app.stack.top!.element.querySelector(".player-caption")?.textContent,
  ).toBe("Carried");
  expect(app.stack.depth).toBe(3);
  press("back");
  expect(focused()).toBe("Épisode 1 · Série A S2E1");
});

test.each(["back", "ok", "hidden"] as const)(
  "%s cancels the countdown and leaves the ended player on Return",
  async (cancel) => {
    const { app, video, screen, press } = seriesPlayback();
    await endEpisode(video);
    await vi.waitFor(() => expect(playNotice()).toContain("Dans 10 s"));
    if (cancel === "hidden") {
      const visibility = vi
        .spyOn(document, "hidden", "get")
        .mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
      visibility.mockRestore();
    } else press(cancel);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(app.stack.top).toBe(screen);
    expect(focused()).toBe("Retour");
    expect(playNotice()).toContain("Lecture terminée.");
  },
);

test.each([
  { position: 30, resume: true },
  { position: 29, resume: false },
])(
  "a successor started at $position s waits for explicit permission",
  async ({ position, resume }) => {
    const { app, video, screen, press } = seriesPlayback();
    saveWatchProgress(app.storage, app.account!.scope, upcoming, {
      position,
      duration: 120,
    });
    await endEpisode(video);
    await vi.waitFor(() => expect(playNotice()).toContain("Épisode suivant"));
    expect(playNotice()?.includes("Reprendre")).toBe(resume);
    expect(playNotice()).toContain("Recommencer");
    await vi.advanceTimersByTimeAsync(11_000);
    expect(app.stack.top).toBe(screen);
    press("back");
    expect(focused()).toBe("Retour");
    expect(
      readWatchEntry(app.storage, app.account!.scope, upcoming)?.position,
    ).toBe(resume ? position : null);
  },
);

test("new progress during the countdown prevents a late automatic start", async () => {
  const { app, video, screen } = seriesPlayback();
  await endEpisode(video);
  await vi.waitFor(() => expect(playNotice()).toContain("Dans 10 s"));
  saveWatchProgress(app.storage, app.account!.scope, upcoming, {
    position: 50,
    duration: 120,
  });
  await vi.advanceTimersByTimeAsync(10_000);
  await vi.waitFor(() =>
    expect(playNotice()).toContain("progression a changé"),
  );
  expect(app.stack.top).toBe(screen);
  expect(
    readWatchEntry(app.storage, app.account!.scope, upcoming)?.position,
  ).toBe(50);
});

test("a new checkpoint during D3 blocks the unmuted start", async () => {
  const { app, video, screen, press } = seriesPlayback();
  await endEpisode(video);
  await vi.waitFor(() => expect(playNotice()).toContain("Dans 10 s"));
  press("up");
  expect(focused()).toBe("Lire maintenant");
  press("ok");
  await vi.waitFor(() => expect(app.stack.top).not.toBe(screen));
  const next = app.stack.top!.element.querySelector("video")!;
  const media = stubMedia(next, [track("en", "EN"), track("de", "DE")]);
  next.dispatchEvent(new Event("loadedmetadata"));
  // The checkpoint lands while D3 waits for the TV to confirm the audio track.
  saveWatchProgress(app.storage, app.account!.scope, upcoming, {
    position: 56,
    duration: 120,
  });
  await vi.waitFor(() => expect(app.stack.top).toBe(screen));
  expect(media.play).not.toHaveBeenCalled();
  expect(focused()).toBe("Retour");
  expect(
    readWatchEntry(app.storage, app.account!.scope, upcoming)?.position,
  ).toBe(56);
});

test("the last episode of the last nonempty season only offers Replay and Return", async () => {
  const { video, screen } = seriesPlayback(2, 2);
  await endEpisode(video);
  await vi.waitFor(() => expect(playNotice()).toContain("Lecture terminée."));
  expect(
    [...screen.element.querySelectorAll(".player-opening button")].map(
      (button) => button.textContent,
    ),
  ).toEqual(["Revoir", "Retour"]);
  expect(focused()).toBe("Retour");
});

test.each(["direct", "commit", "cancel"])(
  "an endpoint seek does not start the next episode (%s)",
  async (end) => {
    const { app, seeked, video, press, watched } = seriesPlayback();
    await vi.advanceTimersByTimeAsync(50);
    const lookup = vi.spyOn(app.library(), "seriesDetails");
    seeked(120);
    if (end !== "direct") press("right");
    video.dispatchEvent(new Event("ended"));
    if (end === "commit") await vi.advanceTimersByTimeAsync(600);
    if (end === "cancel") press("back");
    expect(focused()).toBe("Retour");
    // The only lookup records the successor for Continue watching; nothing is offered.
    expect(lookup).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(
        readWatchEntry(app.storage, app.account!.scope, watched)?.next,
      ).toEqual({ id: "221", season: 2, episode: 1 }),
    );
    expect(playNotice()).not.toContain("Épisode suivant");
  },
);

test("a refusal while looking up the successor ends the session", async () => {
  const { app, seeked } = seriesPlayback();
  await vi.advanceTimersByTimeAsync(50);
  vi.spyOn(app.library(), "seriesDetails").mockRejectedValue(
    new XtreamError("refused"),
  );
  const refused = vi.spyOn(app, "sessionRefused").mockImplementation(() => {});
  seeked(120);
  await vi.waitFor(() => expect(refused).toHaveBeenCalledOnce());
});

test("a refusal still ends the session after a seek back supersedes its lookup", async () => {
  const { app, seeked } = seriesPlayback();
  await vi.advanceTimersByTimeAsync(50);
  let reject: (error: unknown) => void = () => {};
  vi.spyOn(app.library(), "seriesDetails").mockReturnValueOnce(
    new Promise((_, no) => (reject = no)),
  );
  const refused = vi.spyOn(app, "sessionRefused").mockImplementation(() => {});
  seeked(115);
  seeked(40);
  reject(new XtreamError("refused"));
  await vi.waitFor(() => expect(refused).toHaveBeenCalledOnce());
});

test("a failed lookup at 95% lets the natural end record the successor", async () => {
  const { app, video, seeked, watched } = seriesPlayback();
  await vi.advanceTimersByTimeAsync(50);
  const lookup = vi
    .spyOn(app.library(), "seriesDetails")
    .mockRejectedValueOnce(new XtreamError("unavailable"));
  seeked(115);
  await vi.waitFor(() => expect(lookup).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(0);
  await endEpisode(video);
  await vi.waitFor(() => expect(playNotice()).toContain("Dans 10 s"));
  expect(
    readWatchEntry(app.storage, app.account!.scope, watched)?.next?.id,
  ).toBe("221");
});

test("an older lookup from another player cannot overwrite a newer successor", async () => {
  const first = seriesPlayback();
  const { app, watched } = first;
  await vi.advanceTimersByTimeAsync(50);
  const library = app.library();
  const fresh = await library.seriesDetails("2");
  let answer: (details: typeof fresh) => void = () => {};
  const lookup = vi
    .spyOn(library, "seriesDetails")
    .mockReturnValueOnce(new Promise((yes) => (answer = yes)));
  first.seeked(115);
  expect(lookup).toHaveBeenCalledOnce();
  // A replay of the same episode finishes and records the current successor first.
  const replay = seriesPlayback();
  await vi.advanceTimersByTimeAsync(50);
  replay.seeked(115);
  const next = () => readWatchEntry(app.storage, app.account!.scope, watched);
  await vi.waitFor(() => expect(next()?.next?.id).toBe("221"));
  // The stale answer would say the series ends after season 1.
  answer({ ...fresh, seasons: fresh.seasons.filter((s) => s.number <= 1) });
  await vi.advanceTimersByTimeAsync(0);
  expect(next()?.next?.id).toBe("221");
});
test("a startup lookup answering late cannot overwrite a newer successor", async () => {
  const library = fixture.app.library();
  const fresh = await library.seriesDetails("2");
  let answer: (details: typeof fresh) => void = () => {};
  const lookup = vi
    .spyOn(library, "seriesDetails")
    .mockReturnValueOnce(new Promise((yes) => (answer = yes)));
  const { app, seeked, watched } = seriesPlayback();
  await vi.advanceTimersByTimeAsync(50);
  expect(lookup).toHaveBeenCalledOnce();
  seeked(115);
  const next = () => readWatchEntry(app.storage, app.account!.scope, watched);
  await vi.waitFor(() => expect(next()?.next?.id).toBe("221"));
  // The stale startup answer would say the series ends after season 1.
  answer({ ...fresh, seasons: fresh.seasons.filter((s) => s.number <= 1) });
  await vi.advanceTimersByTimeAsync(0);
  expect(next()?.next?.id).toBe("221");
});
test("seeking back from the end and finishing again records the successor again", async () => {
  const { app, video, seeked, watched } = seriesPlayback();
  await vi.advanceTimersByTimeAsync(50);
  const next = () => readWatchEntry(app.storage, app.account!.scope, watched);
  const changed = vi.fn();
  document.addEventListener(PERSONAL_CHANGED, changed);
  try {
    seeked(115);
    await vi.waitFor(() => expect(next()?.next?.id).toBe("221"));
    expect(changed).toHaveBeenCalledOnce();
    seeked(40);
    expect(next()?.next).toBeUndefined();
    await endEpisode(video);
    await vi.waitFor(() => expect(next()?.next?.id).toBe("221"));
    expect(changed.mock.calls.length).toBeGreaterThanOrEqual(2);
  } finally {
    document.removeEventListener(PERSONAL_CHANGED, changed);
  }
});

test.each([
  { season: 1, episode: 1, next: { id: "212", season: 1, episode: 2 } },
  { season: 1, episode: 2, next: { id: "221", season: 2, episode: 1 } },
  { season: 2, episode: 2, next: null },
])(
  "a finished S$season E$episode records its successor for Continue watching",
  async ({ season, episode, next }) => {
    const { app, video, watched } = seriesPlayback(season, episode);
    await endEpisode(video);
    await vi.waitFor(() =>
      expect(
        readWatchEntry(app.storage, app.account!.scope, watched)?.next,
      ).toEqual(next),
    );
  },
);

test("unreadable history does not count as an unstarted successor", async () => {
  const { app, video, screen } = seriesPlayback();
  app.storage.setItem(scopeKey(app.account!.scope, "watch-history"), "{");
  await endEpisode(video);
  await vi.waitFor(() =>
    expect(playNotice()).toContain("L’historique de l’épisode suivant"),
  );
  await vi.advanceTimersByTimeAsync(11_000);
  expect(app.stack.top).toBe(screen);
  expect(focused()).toBe("Retour");
});

function chromeButtons(screen: { element: HTMLElement }) {
  return [...screen.element.querySelectorAll(".player-buttons button")].map(
    (button) => button.getAttribute("aria-label") ?? button.textContent,
  );
}

test("Next episode in the controls resumes the successor at once with the confirmed tracks", async () => {
  const { app, video, screen, press, pause } = seriesPlayback();
  saveWatchProgress(app.storage, app.account!.scope, upcoming, {
    position: 40,
    duration: 120,
  });
  await vi.waitFor(() =>
    expect(chromeButtons(screen)).toEqual([
      "Pause",
      "Épisode suivant",
      "Audio",
      "Sous-titres",
    ]),
  );
  video.currentTime = 30;
  video.dispatchEvent(new Event("timeupdate"));
  saveLanguages(app.storage, app.account!.scope, {
    audio: "en",
    subtitles: "off",
  });
  press("ok");
  press("right");
  expect(focused()).toBe("Épisode suivant");
  press("ok");
  expect(pause).toHaveBeenCalled();
  expect(app.stack.top).not.toBe(screen);
  expect(
    readWatchEntry(app.storage, app.account!.scope, {
      ...upcoming,
      id: "212",
      season: 1,
      episode: 2,
    })?.position,
  ).toBe(30);
  const next = app.stack.top!.element.querySelector("video")!;
  expect(next.src).toMatch(/\/221\.mkv$/);
  const fr = track("fr", "FR");
  const en = track("en", "EN", true);
  const media = stubMedia(next, [en, fr]);
  Object.defineProperty(next, "duration", { value: 120 });
  next.dispatchEvent(new Event("loadedmetadata"));
  await vi.waitFor(() => expect(next.currentTime).toBe(40));
  expect(media.play).not.toHaveBeenCalled();
  media.seeked(40);
  await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
  // French is this episode's confirmed track, ahead of the English preference.
  expect(fr.enabled).toBe(true);
  expect(en.enabled).toBe(false);
  await vi.waitFor(() => expect(app.stack.contains(screen)).toBe(false));
});

test.each([
  { chosen: "en", offered: ["fr", "en"], shown: "English" },
  { chosen: "off", offered: ["fr", "en"], shown: "" },
  { chosen: "en", offered: ["fr"], shown: "French" },
])(
  "Next episode in the controls carries subtitles $chosen to $offered",
  async ({ chosen, offered, shown }) => {
    const names: Record<string, string> = { fr: "French", en: "English" };
    const { app, screen, press } = seriesPlayback(
      1,
      2,
      { audio: "fr", subtitles: "fr" },
      [embedded("fr", "First French"), embedded("en", "First English")],
    );
    await vi.waitFor(() =>
      expect(chromeButtons(screen)).toContain("Épisode suivant"),
    );
    await vi.advanceTimersByTimeAsync(50);
    press("green");
    // The list reads Off, French, English, with French active from the preference.
    press(chosen === "off" ? "up" : "down");
    press("ok");
    // Back closes the panel, then the controls.
    press("back");
    press("back");
    press("ok");
    press("right");
    expect(focused()).toBe("Épisode suivant");
    press("ok");
    expect(app.stack.top).not.toBe(screen);
    const next = app.stack.top!.element.querySelector("video")!;
    const media = stubMedia(
      next,
      [track("fr", "FR", true)],
      offered.map((language) => embedded(language, names[language])),
    );
    next.dispatchEvent(new Event("loadedmetadata"));
    await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
    media.seeked(10);
    const caption =
      app.stack.top!.element.querySelector<HTMLElement>(".player-caption")!;
    expect(caption.hidden ? "" : caption.textContent).toBe(shown);
  },
);

test("Back while Next episode checks returns to the paused episode", async () => {
  const { app, screen, press } = seriesPlayback();
  await vi.waitFor(() =>
    expect(chromeButtons(screen)).toContain("Épisode suivant"),
  );
  press("ok");
  press("right");
  press("ok");
  const next = app.stack.top!;
  expect(next).not.toBe(screen);
  stubMedia(next.element.querySelector("video")!, [track("fr", "FR")]);
  next.element
    .querySelector("video")!
    .dispatchEvent(new Event("loadedmetadata"));
  press("back");
  expect(app.stack.top).toBe(screen);
  expect(document.activeElement).toBe(screen.element.querySelector("video"));
  press("ok");
  expect(focused()).toBe("Reprendre");
});

test("Next episode on an episode that ended under a pending jump leaves the end card alone", async () => {
  const { app, video, screen, press } = seriesPlayback();
  await vi.waitFor(() =>
    expect(chromeButtons(screen)).toContain("Épisode suivant"),
  );
  press("ok");
  press("down");
  press("right");
  video.currentTime = 120;
  video.dispatchEvent(new Event("ended"));
  press("up");
  press("right");
  expect(focused()).toBe("Épisode suivant");
  press("ok");
  expect(app.stack.top).toBe(screen);
  await vi.waitFor(() => expect(playNotice()).toContain("Dans 10 s"));
});

test("Next episode waits for a jump in flight to land", async () => {
  const { app, screen, press, seeked } = seriesPlayback();
  await vi.waitFor(() =>
    expect(chromeButtons(screen)).toContain("Épisode suivant"),
  );
  press("ok");
  press("down");
  press("right");
  press("ok");
  press("up");
  press("right");
  expect(focused()).toBe("Épisode suivant");
  press("ok");
  expect(app.stack.top).toBe(screen);
  seeked(10);
  press("ok");
  expect(app.stack.top).not.toBe(screen);
});

test("the last episode has no Next episode button", async () => {
  const lookup = vi.spyOn(fixture.app.library(), "seriesDetails");
  const { screen } = seriesPlayback(2, 2);
  await vi.waitFor(() => expect(lookup).toHaveBeenCalledOnce());
  await lookup.mock.results[0].value;
  await vi.advanceTimersByTimeAsync(0);
  expect(chromeButtons(screen)).toEqual(["Pause", "Audio", "Sous-titres"]);
});

test("Next episode arriving keeps focus on the focused control", async () => {
  const library = fixture.app.library();
  const original = library.seriesDetails.bind(library);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  vi.spyOn(library, "seriesDetails").mockImplementation(async (...args) => {
    await held;
    return original(...args);
  });
  const { screen, press } = seriesPlayback();
  await vi.advanceTimersByTimeAsync(50);
  press("ok");
  press("right");
  const audio = document.activeElement;
  expect(focused()).toBe("Audio");
  release();
  await vi.waitFor(() =>
    expect(chromeButtons(screen)).toContain("Épisode suivant"),
  );
  expect(document.activeElement).toBe(audio);
  press("left");
  expect(focused()).toBe("Épisode suivant");
});

test("a refused session while looking for the next episode signs out", async () => {
  const { app } = fixture;
  vi.spyOn(app.library(), "seriesDetails").mockRejectedValue(
    new XtreamError("refused"),
  );
  const refused = vi.spyOn(app, "sessionRefused").mockImplementation(() => {});
  seriesPlayback();
  await vi.waitFor(() => expect(refused).toHaveBeenCalledOnce());
});

test("Next episode pauses the MKV reading and Back resumes it", async () => {
  const library = fixture.app.library();
  // The MKV fixture answers every request, so the series is read beforehand.
  vi.spyOn(library, "seriesDetails").mockResolvedValue(
    await library.seriesDetails("2"),
  );
  const view = await playingAss(
    undefined,
    undefined,
    undefined,
    undefined,
    "fr",
    false,
    "ASS",
    "text",
    {
      type: "series",
      id: "212",
      watch: {
        kind: "episode",
        id: "212",
        seriesId: "2",
        season: 1,
        episode: 2,
      },
      episodeOrigin: { seriesName: "Série A" },
    },
  );
  const { app, screen, press, request, until } = view;
  await vi.waitFor(() =>
    expect(chromeButtons(screen)).toContain("Épisode suivant"),
  );
  await until(9);
  expect(view.caption().textContent).toBe("L2");
  const reading = request.mock.calls.at(-1)![1].signal!;
  expect(reading.aborted).toBe(false);
  press("ok");
  press("right");
  press("ok");
  expect(app.stack.top).not.toBe(screen);
  expect(reading.aborted).toBe(true);
  press("back");
  expect(app.stack.top).toBe(screen);
  await vi.advanceTimersByTimeAsync(100);
  press("green");
  expect(view.panel()).toMatch(/texte MKV ASS lu par Sofaly/);
});

test.each([false, true])(
  "Next episode before the MKV reading starts still carries its subtitles (chosen %s)",
  async (chosen) => {
    const library = fixture.app.library();
    vi.spyOn(library, "seriesDetails").mockResolvedValue(
      await library.seriesDetails("2"),
    );
    // The first file request never answers, so this episode's reading never starts.
    const view = await playingAss(
      (request) => (request === 1 ? new Promise(() => {}) : undefined),
      undefined,
      undefined,
      undefined,
      chosen ? "off" : "fr",
      false,
      "ASS",
      "text",
      {
        type: "series",
        id: "212",
        watch: {
          kind: "episode",
          id: "212",
          seriesId: "2",
          season: 1,
          episode: 2,
        },
        episodeOrigin: { seriesName: "Série A" },
      },
    );
    const { app, screen, press } = view;
    await vi.waitFor(() =>
      expect(chromeButtons(screen)).toContain("Épisode suivant"),
    );
    if (chosen) {
      press("green");
      press("down");
      press("down");
      press("ok");
      await vi.advanceTimersByTimeAsync(800);
      press("back");
      press("back");
    } else
      saveLanguages(app.storage, app.account!.scope, {
        audio: "fr",
        subtitles: "off",
      });
    press("ok");
    press("right");
    expect(focused()).toBe("Épisode suivant");
    press("ok");
    expect(app.stack.top).not.toBe(screen);
    const nextVideo = app.stack.top!.element.querySelector("video")!;
    stubMedia(nextVideo, [track("fr", "FR", true)]);
    nextVideo.dispatchEvent(new Event("loadedmetadata"));
    await vi.advanceTimersByTimeAsync(50);
    Object.assign(nextVideo, { mediaId: "_next" });
    await vi.advanceTimersByTimeAsync(2000);
    press("green");
    expect(focused()).toMatch(/^Français/);
  },
);

test("saves every 15 seconds of media progression and flushes pause and Back, not a pending seek", async () => {
  const { video, pause, play, press } = mounted(
    [track("fr", "FR", true)],
    undefined,
    { remember: true },
  );
  Object.defineProperty(video, "duration", { value: 120 });
  await vi.advanceTimersByTimeAsync(50);
  const arrive = (time: number) => {
    video.currentTime = time;
    video.dispatchEvent(new Event("timeupdate"));
  };
  arrive(29);
  expect(saved()?.position).toBeNull();
  arrive(30);
  expect(saved()?.position).toBe(30);
  arrive(44);
  expect(saved()?.position).toBe(30);
  arrive(45);
  expect(saved()?.position).toBe(45);
  arrive(51);
  pause.call(video);
  expect(saved()?.position).toBe(51);
  await play.call(video);
  arrive(55);
  press("right");
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(65);
  press("back");
  press("back");
  expect(saved()?.position).toBe(55);
});

test("resume waits for a confirmed landing before starting playback", async () => {
  const resume = { position: 48, duration: 120 };
  const { app, video, play, seeked } = mounted(
    [track("fr", "FR", true)],
    undefined,
    { resume, remember: true },
  );
  saveWatchProgress(app.storage, app.account!.scope, watch, resume);
  Object.defineProperty(video, "duration", { value: 120 });
  await vi.advanceTimersByTimeAsync(50);
  expect(video.currentTime).toBe(48);
  expect(play).not.toHaveBeenCalled();
  seeked(47);
  await vi.advanceTimersByTimeAsync(0);
  expect(play).toHaveBeenCalledOnce();
  expect(saved()?.position).toBe(47);
});

test.each([
  { failure: "a changed duration", duration: 150, landing: null },
  { failure: "an out-of-tolerance landing", duration: 120, landing: 45 },
])(
  "$failure offers Start over or Back and keeps the saved point",
  async ({ duration, landing }) => {
    const resume = { position: 48, duration: 120 };
    const { app, video, play, press, seeked } = mounted(
      [track("fr", "FR", true)],
      undefined,
      { resume, remember: true },
    );
    saveWatchProgress(app.storage, app.account!.scope, watch, resume);
    Object.defineProperty(video, "duration", { value: duration });
    await vi.advanceTimersByTimeAsync(50);
    if (landing !== null) {
      expect(video.currentTime).toBe(48);
      seeked(landing);
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(focused()).toBe("Retour");
    expect(document.querySelector(".player-opening")?.textContent).toContain(
      "Recommencer",
    );
    expect(play).not.toHaveBeenCalled();
    press("back");
    expect(focused()).toBe("Lire");
    expect(saved()?.position).toBe(48);
  },
);

test("retry uses the latest confirmed position rather than the original resume point", async () => {
  const resume = { position: 48, duration: 120 };
  const tracks = [track("fr", "FR", true)];
  const { app, video, press, seeked } = mounted(tracks, undefined, {
    resume,
    remember: true,
  });
  Object.defineProperty(video, "duration", { value: 120 });
  await vi.advanceTimersByTimeAsync(50);
  seeked(48);
  await vi.advanceTimersByTimeAsync(0);
  video.currentTime = 80;
  video.dispatchEvent(new Event("timeupdate"));
  video.dispatchEvent(new Event("error"));
  expect(saved()?.position).toBe(80);

  press("ok");
  const retried = app.stack.top!.element.querySelector("video")!;
  const media = stubMedia(retried, tracks);
  Object.defineProperty(retried, "duration", { value: 120 });
  retried.dispatchEvent(new Event("loadedmetadata"));
  await vi.advanceTimersByTimeAsync(50);
  expect(retried.currentTime).toBe(80);
  media.seeked(80);
  await vi.advanceTimersByTimeAsync(0);
  expect(saved()?.position).toBe(80);
});

test("a confirmed backward platform seek flushes progress and resets the cadence", async () => {
  const { video, seeked } = mounted([track("fr", "FR", true)], undefined, {
    remember: true,
  });
  Object.defineProperty(video, "duration", { value: 120 });
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 100;
  video.dispatchEvent(new Event("timeupdate"));
  expect(saved()?.position).toBe(100);
  seeked(60);
  expect(saved()?.position).toBe(60);
  video.currentTime = 75;
  video.dispatchEvent(new Event("timeupdate"));
  expect(saved()?.position).toBe(75);
});

// Play/Pause is a pictogram: its label is what OK does.
const focused = () => {
  const active = document.activeElement;
  return active?.classList.contains("player-toggle")
    ? active.getAttribute("aria-label")
    : active?.textContent;
};

function stubPalm(
  hold = false,
  subtitleTrackInfo: Record<string, string>[] = [
    { language: "eng" },
    { language: "fre", codec: "pgs", private_title: "x" },
  ],
  accepts: (body: Record<string, unknown>) => boolean = () => true,
) {
  const sent: {
    uri: string;
    body: Record<string, unknown>;
    reply: (ok: boolean) => void;
  }[] = [];
  vi.stubGlobal(
    "PalmServiceBridge",
    class {
      onservicecallback: ((text: string) => void) | null = null;
      call(uri: string, payload: string) {
        const body = JSON.parse(payload) as Record<string, unknown>;
        sent.push({
          uri,
          body,
          reply: (ok) =>
            this.onservicecallback?.(JSON.stringify({ returnValue: ok })),
        });
        if (hold && !uri.endsWith("/subscribe")) return;
        const reply = uri.endsWith("/subscribe")
          ? {
              sourceInfo: {
                programInfo: [{ subtitleTrackInfo }],
              },
            }
          : { returnValue: accepts(body) };
        queueMicrotask(() => this.onservicecallback?.(JSON.stringify(reply)));
      }
      cancel() {}
    },
  );
  return sent;
}

/** The default look asked of the TV each time its text is turned on. */
const LOOK = [
  { mediaId: "_media", fontSize: 0 },
  { mediaId: "_media", bgColor: "black" },
  { mediaId: "_media", bgOpacity: 219 },
];

test("an embedded image track hidden from the web falls back to the TV pipeline without offset", async () => {
  const sent = stubPalm();
  const { press, video } = mounted([track("fr", "FR", true)], {
    audio: "fr",
    subtitles: "fr",
  });
  await vi.advanceTimersByTimeAsync(50);
  Object.assign(video, { mediaId: "_media" });
  await vi.advanceTimersByTimeAsync(300);
  // The track is chosen only 500 ms after the text is switched on, like the working reference.
  expect(sent.map(({ uri }) => uri)).toEqual([
    "luna://com.webos.media/subscribe",
    "luna://com.webos.media/unsubscribe",
    "luna://com.webos.media/setSubtitleEnable",
    "luna://com.webos.media/setSubtitleFontSize",
    "luna://com.webos.media/setSubtitleBackgroundColor",
    "luna://com.webos.media/setSubtitleBackgroundOpacity",
  ]);
  await vi.advanceTimersByTimeAsync(500);
  expect(sent.map(({ uri, body }) => [uri, body])).toEqual([
    [
      "luna://com.webos.media/subscribe",
      { mediaId: "_media", subscribe: true },
    ],
    ["luna://com.webos.media/unsubscribe", { mediaId: "_media" }],
    [
      "luna://com.webos.media/setSubtitleEnable",
      { mediaId: "_media", enable: true },
    ],
    ["luna://com.webos.media/setSubtitleFontSize", LOOK[0]],
    ["luna://com.webos.media/setSubtitleBackgroundColor", LOOK[1]],
    ["luna://com.webos.media/setSubtitleBackgroundOpacity", LOOK[2]],
    [
      "luna://com.webos.media/selectTrack",
      { mediaId: "_media", type: "text", index: 1 },
    ],
  ]);
  const reapplied = sent.length;
  video.dispatchEvent(new Event("seeked"));
  await vi.advanceTimersByTimeAsync(2000);
  expect(sent).toHaveLength(reapplied);
  press("ok");
  press("down");
  press("right");
  // OK on the timeline seeks to the prepared target at once.
  press("ok");
  // A TV event delivered while the jump is still seeking must not consume it.
  Object.defineProperty(video, "seeking", { configurable: true, value: true });
  video.dispatchEvent(new Event("seeked"));
  await vi.advanceTimersByTimeAsync(100);
  expect(sent).toHaveLength(reapplied);
  Object.defineProperty(video, "seeking", { configurable: true, value: false });
  video.dispatchEvent(new Event("seeked"));
  await vi.advanceTimersByTimeAsync(2000);
  expect(sent.slice(reapplied).map(({ body }) => body)).toEqual([
    { mediaId: "_media", enable: true },
    ...LOOK,
  ]);
  press("yellow");
  expect(document.querySelector(".player-panel")?.textContent).toContain(
    "Le décalage n’est pas disponible",
  );
  press("back");
  press("green");
  const panel = () => document.querySelector(".player-panel")?.textContent;
  expect(panel()).toContain("intégré (TV)");
  expect(panel()).toContain(
    "natif pistes 2 [eng, fre/pgs] champs language,codec +1 autres · texte TV activé · abonnement fermé · messages 1 · dernier setSubtitleEnable ok 0:10 · réapplications 1 · style TV [taille 0 ok, noir ok, fond 219 ok] · sauts non demandés 2",
  );
  expect(focused()).toBe("Français · intégré (TV)");
  const focusedButton = document.activeElement;
  video.dispatchEvent(new Event("seeked"));
  expect(panel()).toContain("sauts non demandés 3");
  expect(document.activeElement).toBe(focusedButton);
  press("up");
  press("up");
  expect(focused()).toBe("Désactiver");
  press("ok");
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.at(-1)?.body).toEqual({ mediaId: "_media", enable: false });
  expect(panel()).toContain("Sous-titres désactivés");
});

/** An MKV with a French line every 4 s and English images, both only "text" for the TV. */
async function playingAss(
  answer?: Parameters<typeof serveMkv>[1],
  rate?: number,
  textSources?: TextSources,
  accepts?: (body: Record<string, unknown>) => boolean,
  subtitles: Languages["subtitles"] = "fr",
  remember = false,
  format: "ASS" | "SRT" = "ASS",
  tvFormat = "text",
  item?: Partial<Playable>,
) {
  const sent = stubPalm(
    false,
    [
      { language: "en", type: "text" },
      { language: "fr", type: tvFormat },
    ],
    accepts,
  );
  const view = mounted(
    [track("fr", "FR", true)],
    { audio: "fr", subtitles },
    { textSources, remember, item },
  );
  const lines = Array.from({ length: 200 }, (_, i) => ({
    start: i * 4,
    text: `{\\an8}L${i}`,
    video: 200_000,
    plain: format === "SRT",
  }));
  const request = serveMkv(
    mkvFile(lines, [
      mkvTrack(1, "S_HDMV/PGS", "eng"),
      mkvTrack(2, format === "ASS" ? "S_TEXT/ASS" : "S_TEXT/UTF8", "fre"),
    ]),
    answer,
    rate,
  );
  const { video } = view;
  let frozen = false;
  setInterval(() => {
    if (video.paused || video.seeking || frozen) return;
    video.currentTime += 0.25;
    video.dispatchEvent(new Event("timeupdate"));
  }, 250);
  await vi.advanceTimersByTimeAsync(50);
  Object.assign(video, { mediaId: "_media" });
  await vi.advanceTimersByTimeAsync(800);
  return {
    ...view,
    request,
    freeze: (value = true) => void (frozen = value),
    commands: () => sent.slice(2).map(({ body }) => body),
    notice: () =>
      view.screen.element.querySelector(".player-notice")!.textContent,
    panel: () => document.querySelector(".player-panel")!.textContent,
    /** Advances until the clock shows a moment, in seconds. */
    until: async (time: number) => {
      while (video.currentTime < time) await vi.advanceTimersByTimeAsync(250);
    },
  };
}

const SHOW_EN = [
  { mediaId: "_media", enable: true },
  ...LOOK,
  { mediaId: "_media", type: "text", index: 0 },
];
const SHOW_FR = [
  { mediaId: "_media", enable: true },
  ...LOOK,
  { mediaId: "_media", type: "text", index: 1 },
];
const HIDE = { mediaId: "_media", enable: false };

test.each([
  "reader",
  "tv",
  "refused",
  "superseded",
  "reselected",
  "current",
] as const)(
  "only a confirmed, current MKV choice is saved (%s)",
  async (result) => {
    const automatic = result === "reselected" || result === "current";
    const view = await playingAss(
      result === "tv" || result === "refused"
        ? () => new Response("no", { status: 403 })
        : undefined,
      undefined,
      undefined,
      ({ enable }) => result !== "refused" || enable !== true,
      automatic ? "fr" : "off",
      true,
    );
    const { app, press, until, commands, caption } = view;
    const scope = app.account!.scope;
    expect(
      saveTrackIntent(app.storage, scope, watch, { subtitles: null }),
    ).toBe(true);
    const saved = () => readTrackIntent(app.storage, scope, watch)?.subtitles;
    const french = { language: "fr", kind: "native:text", label: "" };
    if (result === "current") {
      await until(9);
      // A default selection, even when confirmed, must not save on its own.
      expect(saved()).toBeNull();
    }
    press("green");
    if (!automatic) {
      press("down");
      press("down");
    }
    expect(focused()).toBe(
      `Français · intégré (${automatic ? "Sofaly" : "TV"})`,
    );
    press("ok");
    expect(saved()).toEqual(result === "current" ? french : null);
    if (result === "superseded") {
      press("up");
      press("up");
      expect(focused()).toBe("Désactiver");
      press("ok");
    }
    await until(9);
    if (result === "reader" || automatic) {
      expect(caption().textContent).toBe("L2");
      expect(commands()).toEqual([]);
    } else if (result === "tv") {
      expect(commands()).toEqual(SHOW_FR);
    } else if (result === "refused") {
      expect(commands()).toEqual([SHOW_FR[0], HIDE, HIDE]);
    }
    expect(saved()).toEqual(
      result === "reader" || result === "tv" || automatic ? french : null,
    );
  },
);

test("an MKV save failure updates the open subtitles panel without moving focus", async () => {
  const { app, press, until, caption } = await playingAss(
    undefined,
    undefined,
    undefined,
    undefined,
    "off",
    true,
  );
  const saved = () => readTrackIntent(app.storage, app.account!.scope, watch);
  const status = () =>
    app.stack.top?.element.querySelector(".player-panel [role=status]")
      ?.textContent;
  vi.spyOn(app.storage, "setItem").mockImplementationOnce(() => {
    throw new DOMException("denied", "QuotaExceededError");
  });
  press("green");
  reach(press, "Français · intégré (TV)");
  press("ok");
  press("down");
  const nextControl = focused();
  expect(nextControl).not.toBe("Français · intégré (Sofaly)");
  await until(9);
  expect(caption().textContent).toBe("L2");
  expect(saved()).toBeUndefined();
  expect(status()).toBe("Sous-titres : choix non mémorisé.");
  expect(focused()).toBe(nextControl);

  press("up");
  expect(focused()).toBe("Français · intégré (Sofaly)");
  press("ok");
  expect(status()).toBe("Français · intégré (Sofaly)");
  expect(saved()?.subtitles?.language).toBe("fr");
});

test.each(["ASS", "SRT"] as const)(
  "Sofaly draws an %s track without the TV's text ever being turned on",
  async (format) => {
    const { caption, commands, panel, press, request, seeked, until, video } =
      await playingAss(
        undefined,
        undefined,
        undefined,
        undefined,
        "fr",
        false,
        format,
      );
    await until(9);
    expect(caption().textContent).toBe("L2");
    await until(10.5);
    expect(caption().hidden).toBe(true);

    press("green");
    expect(focused()).toBe("Français · intégré (Sofaly)");
    expect(panel()).toContain("Anglais · intégré (TV)");
    expect(panel()).not.toContain("Français · intégré (TV)");
    expect(panel()).toContain(`texte MKV ${format} lu par Sofaly`);
    expect(panel()).toMatch(/lignes \d+\/200/);
    expect(panel()).toContain("texte TV jamais activé");
    const read = request.mock.calls.length;
    press("ok");
    await vi.advanceTimersByTimeAsync(2000);
    expect(request).toHaveBeenCalledTimes(read);
    press("back");

    press("yellow");
    for (let i = 0; i < 10; i++) press("right");
    expect(panel()).toContain("+1,0 s");
    await until(12.5);
    expect(caption().hidden).toBe(true);
    await until(13.25);
    expect(caption().textContent).toBe("L3");
    press("back");

    // A jump must not make the TV draw its own text.
    press("down");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Position");
    press("right");
    press("ok");
    seeked(video.currentTime);
    await vi.advanceTimersByTimeAsync(2500);
    expect(caption().textContent).toBe("L6");

    press("green");
    press("up");
    press("up");
    expect(focused()).toBe("Désactiver");
    press("ok");
    await vi.advanceTimersByTimeAsync(0);
    expect(caption().hidden).toBe(true);
    const requests = request.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(request).toHaveBeenCalledTimes(requests);
    expect(commands()).toEqual([]);
  },
);

test("controls, jumps, panels and a cut answer never hand an ASS track to the TV", async () => {
  // The first five minutes arrive in 77 s, so every step below happens while they do.
  const { caption, commands, panel, press, request, seeked, until, video } =
    await playingAss(undefined, 200);
  const expectSameReading = () => {
    expect(commands()).toEqual([]);
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[2][1].signal!.aborted).toBe(false);
  };
  await until(9);
  press("ok");
  expect(focused()).toBe("Pause");
  press("back");
  expect(document.activeElement).toBe(video);
  press("ok");
  await vi.advanceTimersByTimeAsync(6000);
  expect(document.activeElement).toBe(video);
  expectSameReading();

  for (const [key, step] of [
    ["right", 10],
    ["left", -10],
    ["right", 10],
  ] as const) {
    const target = Math.floor(video.currentTime) + step;
    press(key);
    press("ok");
    expect(Math.floor(video.currentTime)).toBe(target);
    seeked(video.currentTime);
    await vi.advanceTimersByTimeAsync(3000);
    expectSameReading();
  }
  press("back");

  press("green");
  expect(focused()).toBe("Français · intégré (Sofaly)");
  press("down");
  expect(focused()).toBe("Décalage0,0 s");
  press("ok");
  press("right");
  await vi.advanceTimersByTimeAsync(1000);
  press("left");
  press("back");
  expect(focused()).toBe("Décalage0,0 s");
  press("back");
  expect(document.querySelector(".player-panel")).toBeNull();
  press("back");
  await vi.advanceTimersByTimeAsync(1000);
  expectSameReading();

  // The server cuts the answer: the lines already read stay, and one request asks for the rest.
  request.cut();
  await until(49);
  expect(commands()).toEqual([]);
  expect(caption().textContent).toBe("L12");
  await until(181);
  expect(commands()).toEqual([]);
  expect(caption().textContent).toBe("L45");
  expect(request).toHaveBeenCalledTimes(4);
  press("green");
  expect(panel()).toContain("texte TV jamais activé");
  expect(panel()).toContain("texte MKV ASS lu par Sofaly");
});

test("a track in another format goes to the TV once the file tells, and is not examined again", async () => {
  const { commands, notice, panel, press, request, until } = await playingAss(
    undefined,
    undefined,
    undefined,
    undefined,
    "en",
  );
  await until(5);
  expect(commands()).toEqual(SHOW_EN);
  expect(notice()).toBe("");
  press("green");
  expect(focused()).toBe("Anglais · intégré (TV)");
  expect(panel()).toContain("PGS laissé à la TV");
  expect(panel()).toContain("texte TV activé");
  // Choosing it again stays on the TV's path: nothing is turned off or requested.
  press("ok");
  await vi.advanceTimersByTimeAsync(3000);
  expect(commands()).toEqual([...SHOW_EN, ...SHOW_EN]);
  expect(request).toHaveBeenCalledOnce();

  // Text the TV already draws is turned off before Sofaly draws.
  press("down");
  expect(focused()).toBe("Français · intégré (TV)");
  press("ok");
  await vi.advanceTimersByTimeAsync(5000);
  expect(commands().slice(2 * SHOW_EN.length)).toEqual([HIDE]);
  expect(focused()).toBe("Français · intégré (Sofaly)");
  expect(panel()).toMatch(/texte TV coupé · .*dernier setSubtitleEnable ok/);
});

test("after a refusal, an ASS track keeps the lines already read, never the TV's, until a press", async () => {
  const { caption, commands, notice, panel, press, request, until } =
    await playingAss((sent) =>
      sent === 4 ? new Response("no", { status: 403 }) : undefined,
    );
  await until(5);
  expect(caption().textContent).toBe("L1");
  // The first stretch covers five minutes: the next request comes one minute before its end.
  await until(238);
  expect(request).toHaveBeenCalledTimes(3);
  expect(commands()).toEqual([]);
  await until(250);
  expect(request).toHaveBeenCalledTimes(4);
  expect(notice()).toContain(
    "Français · intégré (Sofaly) : lecture par Sofaly arrêtée. Seules les répliques déjà lues s’affichent.",
  );
  await vi.advanceTimersByTimeAsync(10_000);
  expect(notice()).toBe("");
  await until(301);
  expect(caption().textContent).toBe("L75");
  await until(313);
  expect(caption().hidden).toBe(true);
  expect(request).toHaveBeenCalledTimes(4);
  expect(commands()).toEqual([]);

  press("green");
  expect(panel()).toContain("lecture par Sofaly arrêtée");
  expect(panel()).toContain("arrêt refus 403 sans redirection");
  expect(panel()).toContain("texte TV jamais activé");
  expect(focused()).toBe("Réessayer");
  press("ok");
  await until(321);
  expect(request.mock.calls.length).toBeGreaterThan(4);
  expect(focused()).toBe("Français · intégré (Sofaly)");
  expect(caption().textContent).toBe("L80");
  expect(commands()).toEqual([]);
});

test("after a refusal, an SRT track goes to the TV, and back to Sofaly on a press", async () => {
  const { caption, commands, notice, panel, press, request, until } =
    await playingAss(
      (sent) => (sent === 4 ? new Response("no", { status: 403 }) : undefined),
      undefined,
      undefined,
      undefined,
      "fr",
      false,
      "SRT",
    );
  await until(5);
  expect(caption().textContent).toBe("L1");
  await until(238);
  expect(commands()).toEqual([]);
  await until(250);
  expect(commands()).toEqual(SHOW_FR);
  expect(notice()).toContain(
    "Français · intégré (TV) : lecture par Sofaly arrêtée. L’affichage est rendu à la TV, sans décalage possible.",
  );
  // The lines Sofaly had read ahead must not show over the TV's.
  await until(253);
  expect(caption().hidden).toBe(true);
  expect(request).toHaveBeenCalledTimes(4);

  press("green");
  expect(focused()).toBe("Réessayer");
  press("ok");
  await until(265);
  expect(focused()).toBe("Français · intégré (Sofaly)");
  expect(panel()).toContain("texte TV coupé");
  expect(commands()).toEqual([...SHOW_FR, HIDE]);
  expect(caption().textContent).toBe("L66");
});

test.each([
  ["text", "peut omettre des répliques"],
  ["srt", "sans décalage possible"],
])(
  "a refusal before the file is examined hands a track the TV calls %s to the TV at once",
  async (tvFormat, consequence) => {
    const { commands, notice, request, until } = await playingAss(
      () => new Response("no", { status: 403 }),
      undefined,
      undefined,
      undefined,
      "fr",
      false,
      "SRT",
      tvFormat,
    );
    await until(8);
    expect(request).toHaveBeenCalledOnce();
    expect(commands()).toEqual(SHOW_FR);
    expect(notice()).toContain("lecture par Sofaly arrêtée");
    expect(notice()).toContain(consequence);
  },
);

test("after the video stops, playback resumes without the TV's text or extra reading", async () => {
  const { commands, freeze, press, request, until } = await playingAss();
  await until(9);
  freeze();
  await vi.advanceTimersByTimeAsync(4000);
  // The video fails before the reader itself notices that it is frozen.
  document.querySelector("video")!.dispatchEvent(new Event("error"));
  const requests = request.mock.calls.length;
  expect(focused()).toBe("Réessayer");
  press("ok");
  const video = document.querySelector("video")!;
  stubMedia(video, [track("fr", "FR", true)]);
  video.dispatchEvent(new Event("loadedmetadata"));
  await vi.advanceTimersByTimeAsync(50);
  Object.assign(video, { mediaId: "_media" });
  await vi.advanceTimersByTimeAsync(5000);
  expect(request).toHaveBeenCalledTimes(requests);
  expect(document.querySelector(".player-notice")?.textContent).toContain(
    "lecture par Sofaly arrêtée",
  );
  // The new player has not read the file, yet still knows that this track is ASS.
  expect(commands()).not.toContainEqual(SHOW_FR[0]);
});

test("an ASS track stays known through a retry that fails before the TV lists its tracks", async () => {
  const { commands, freeze, press, until } = await playingAss();
  await until(9);
  freeze();
  await vi.advanceTimersByTimeAsync(4000);
  document.querySelector("video")!.dispatchEvent(new Event("error"));
  press("ok");
  // The second player fails before the TV has said anything about its tracks.
  document.querySelector("video")!.dispatchEvent(new Event("error"));
  expect(focused()).toBe("Réessayer");
  press("ok");
  const video = document.querySelector("video")!;
  stubMedia(video, [track("fr", "FR", true)]);
  video.dispatchEvent(new Event("loadedmetadata"));
  await vi.advanceTimersByTimeAsync(50);
  Object.assign(video, { mediaId: "_media" });
  await vi.advanceTimersByTimeAsync(5000);
  expect(commands()).not.toContainEqual(SHOW_FR[0]);
});

test("a jump that never lands keeps the lines already read once it is retried", async () => {
  const { caption, commands, press, request, seeked, until, video } =
    await playingAss();
  await until(9);
  press("right");
  press("ok");
  Object.defineProperty(video, "seeking", { configurable: true, value: true });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(focused()).toBe("Réessayer");
  const requests = request.mock.calls.length;
  press("ok");
  Object.defineProperty(video, "seeking", { configurable: true, value: false });
  seeked(19);
  await until(21);
  expect(caption().textContent).toBe("L5");
  expect(commands()).toEqual([]);
  expect(request).toHaveBeenCalledTimes(requests);
});

test("a jump that fails while an external file loads also keeps the lines already read", async () => {
  const url = `${fixture.fake.origin}/fixture/en.vtt`;
  const { caption, commands, press, seeked, until, video } = await playingAss(
    () =>
      vi.mocked(fetch).mock.calls.at(-1)![0] === url
        ? new Promise(() => {})
        : undefined,
    undefined,
    {
      status: "listed",
      eligible: [{ language: "en", format: "vtt", url }],
      ineligible: 0,
    },
  );
  await until(9);
  press("right");
  press("ok");
  Object.defineProperty(video, "seeking", { configurable: true, value: true });
  await vi.advanceTimersByTimeAsync(5000);
  press("green");
  while (focused() !== "Anglais · fichier externe") press("up");
  press("ok");
  await vi.advanceTimersByTimeAsync(5000);
  expect(focused()).toBe("Réessayer");
  press("ok");
  Object.defineProperty(video, "seeking", { configurable: true, value: false });
  seeked(19);
  await until(21);
  expect(caption().textContent).toBe("L5");
  expect(commands()).toEqual([]);
});

test("lines that are late after a jump are waited for, without the TV", async () => {
  const { caption, commands, panel, press, request, seeked, until, video } =
    await playingAss((sent) =>
      sent === 4
        ? new Promise((done) => setTimeout(() => done(undefined), 8000))
        : undefined,
    );
  await until(9);
  press("green");
  expect(panel()).toMatch(/lignes \d+\/200 ·/);
  seeked(500);
  await until(507);
  expect(panel()).toMatch(/lignes \d+\/200 \(attente\)/);
  expect(caption().hidden).toBe(true);
  await until(513);
  expect(caption().textContent).toBe("L128");
  expect(commands()).toEqual([]);
  expect(request).toHaveBeenCalledTimes(4);
  expect(video.paused).toBe(false);
});

test("reading stops before an external file loads, and resumes only if it fails", async () => {
  const source = (language: string) => ({
    language,
    format: "vtt" as const,
    url: `${fixture.fake.origin}/fixture/${language}.vtt`,
  });
  let answer = new Response("no", { status: 500 });
  const signals: AbortSignal[] = [];
  let overlapped = false;
  // At this pace the first stretch is still arriving when the file is chosen.
  const { commands, panel, press, request, until } = await playingAss(
    () => {
      const [url, { signal }] = vi.mocked(fetch).mock.calls.at(-1) as [
        string,
        RequestInit,
      ];
      if (!url.endsWith(".vtt")) return void signals.push(signal!);
      overlapped ||= signals.at(-1)!.aborted === false;
      return answer;
    },
    120,
    { status: "listed", eligible: [source("en")], ineligible: 0 },
  );
  await until(30);
  expect(request).toHaveBeenCalledTimes(3);
  press("green");
  while (focused() !== "Anglais · fichier externe") press("up");
  press("ok");
  await vi.advanceTimersByTimeAsync(5000);
  expect(overlapped).toBe(false);
  expect(panel()).toContain(
    "Anglais · fichier externe : changement impossible",
  );
  // One request for the file, then the reading goes on where it was.
  expect(request).toHaveBeenCalledTimes(5);
  expect(panel()).toContain("texte MKV ASS lu par Sofaly");

  answer = new Response("WEBVTT\n\n00:10.000 --> 00:12.000\nSidecar EN");
  press("ok");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(overlapped).toBe(false);
  expect(request).toHaveBeenCalledTimes(6);
  expect(panel()).toContain("texte MKV inactif");
  expect(commands()).toEqual([]);
});

test("Sofaly still draws after an external file failed, and the failure stays announced", async () => {
  const url = `${fixture.fake.origin}/fixture/en.vtt`;
  const { caption, commands, notice, panel, press, until } = await playingAss(
    () =>
      vi.mocked(fetch).mock.calls.at(-1)![0] === url
        ? new Response("no", { status: 500 })
        : undefined,
    undefined,
    {
      status: "listed",
      eligible: [{ language: "en", format: "vtt", url }],
      ineligible: 0,
    },
  );
  await until(1.5);
  press("green");
  while (focused() !== "Anglais · fichier externe") press("up");
  press("ok");
  await until(12);
  // The viewer is reading the failure: nothing moves under the focus.
  expect(panel()).toContain("changement impossible");
  expect(focused()).toBe("Réessayer");
  press("back");
  press("back");
  await until(13);
  expect(commands()).toEqual([]);
  expect(caption().textContent).toBe("L3");
  expect(notice()).toContain(
    "Anglais · fichier externe : changement impossible",
  );
  press("green");
  expect(focused()).toBe("Réessayer");
  expect(panel()).toContain("changement impossible");
});

test("a TV that refuses the track back is not asked again unasked", async () => {
  const { commands, notice, request, until } = await playingAss(
    () => new Response("no", { status: 403 }),
    undefined,
    undefined,
    ({ enable }) => enable !== true,
  );
  await until(10);
  // One attempt, then the text is confirmed off, twice.
  expect(commands()).toEqual([SHOW_FR[0], HIDE, HIDE]);
  expect(notice()).toContain(
    "Sous-titres · Français · intégré (TV) : changement impossible",
  );
  expect(request).toHaveBeenCalledOnce();
});

test("no text counts as active when the TV refuses a track that Sofaly does not read", async () => {
  const { commands, panel, press, until } = await playingAss(
    undefined,
    undefined,
    undefined,
    ({ enable }) => enable !== true,
    "en",
  );
  await until(10);
  expect(commands()).toEqual([SHOW_EN[0], HIDE, HIDE]);
  press("green");
  expect(panel()).toContain("Anglais · intégré (TV) : changement impossible");
  press("back");
  expect(focused()).toBe("Désactiver");
});

test("an eligible external file stays ahead of TV-drawn embedded text", async () => {
  const sent = stubPalm();
  const request = vi.fn(
    async () => new Response("WEBVTT\n\n00:10.000 --> 00:12.000\nSidecar FR"),
  );
  vi.stubGlobal("fetch", request);
  const { press, video } = mounted(
    [track("fr", "FR", true)],
    { audio: "fr", subtitles: "fr" },
    {
      textSources: {
        status: "listed",
        eligible: [
          {
            language: "fr",
            format: "vtt",
            url: `${fixture.fake.origin}/fixture/fr.vtt`,
          },
        ],
        ineligible: 0,
      },
    },
  );
  await vi.advanceTimersByTimeAsync(50);
  expect(request).toHaveBeenCalledOnce();
  Object.assign(video, { mediaId: "_media" });
  await vi.advanceTimersByTimeAsync(300);
  expect(sent.map(({ uri }) => uri)).toEqual([
    "luna://com.webos.media/subscribe",
    "luna://com.webos.media/unsubscribe",
  ]);
  press("green");
  expect(focused()).toBe("Français · fichier externe");
});

test("switching to TV-drawn text shows one layer and a seek cannot undo a pending Off", async () => {
  const sent = stubPalm(true);
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () => new Response("WEBVTT\n\n00:10.000 --> 00:12.000\nSidecar FR"),
    ),
  );
  const { caption, press, seeked, video } = mounted(
    [track("fr", "FR", true)],
    { audio: "fr", subtitles: "fr" },
    {
      textSources: {
        status: "listed",
        eligible: [
          {
            language: "fr",
            format: "vtt",
            url: `${fixture.fake.origin}/fixture/fr.vtt`,
          },
        ],
        ineligible: 0,
      },
    },
  );
  await vi.advanceTimersByTimeAsync(50);
  Object.assign(video, { mediaId: "_media" });
  await vi.advanceTimersByTimeAsync(300);
  seeked(10);
  expect(caption().textContent).toBe("Sidecar FR");
  press("green");
  expect(focused()).toBe("Français · fichier externe");
  press("down");
  press("down");
  expect(focused()).toBe("Français · intégré (TV)");
  press("ok");
  expect(caption().hidden).toBe(true);
  sent.at(-1)!.reply(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(sent.at(-1)?.body).toEqual({
    mediaId: "_media",
    type: "text",
    index: 1,
  });
  sent.at(-1)!.reply(true);
  press("up");
  press("up");
  press("up");
  expect(focused()).toBe("Désactiver");
  press("ok");
  const pending = sent.length;
  expect(sent.at(-1)?.body).toEqual({ mediaId: "_media", enable: false });
  const off = sent.at(-1)!;
  // A viewer's own +10 s while Off is unanswered must not turn the text back on.
  press("back");
  press("down");
  press("right");
  press("ok");
  seeked(21);
  await vi.advanceTimersByTimeAsync(1000);
  expect(sent).toHaveLength(pending);
  off.reply(true);
  press("green");
  expect(document.querySelector(".player-panel")?.textContent).toContain(
    "Sous-titres désactivés",
  );
  expect(caption().hidden).toBe(true);
});

test("an unusable external file leaves the TV-drawn track on screen", async () => {
  const sent = stubPalm();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("WEBVTT\n\n")),
  );
  const { press, video } = mounted(
    [track("fr", "FR", true)],
    { audio: "fr", subtitles: "fr" },
    {
      textSources: {
        status: "listed",
        eligible: [
          {
            language: "en",
            format: "vtt",
            url: `${fixture.fake.origin}/fixture/en.vtt`,
          },
        ],
        ineligible: 0,
      },
    },
  );
  await vi.advanceTimersByTimeAsync(50);
  Object.assign(video, { mediaId: "_media" });
  await vi.advanceTimersByTimeAsync(800);
  const settled = sent.length;
  expect(sent.at(-1)?.body).toEqual({
    mediaId: "_media",
    type: "text",
    index: 1,
  });
  press("green");
  expect(focused()).toBe("Français · intégré (TV)");
  press("up");
  press("up");
  expect(focused()).toBe("Anglais · fichier externe");
  press("ok");
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toHaveLength(settled);
  expect(document.querySelector(".player-panel")?.textContent).toContain(
    "changement impossible",
  );
});

test("the Subtitles panel shows a title-free track diagnostic", async () => {
  const tracks = notifying<AudioTrack>([
    track("fr", "FR", true),
    track("en", "EN"),
  ]);
  const { press } = mounted(
    tracks,
    { audio: "fr", subtitles: "off" },
    { textSources: { status: "listed", eligible: [], ineligible: 1 } },
  );
  await vi.advanceTimersByTimeAsync(50);
  press("ok");
  press("right");
  press("right");
  expect(focused()).toBe("Sous-titres");
  press("ok");
  const line = document.querySelector(".player-diagnostic");
  expect(line?.textContent).toBe(
    "Diagnostic : texte 0 · audio 2 [main/fr, main/en] · fichiers externes listés 0 utilisables, 1 ignorés · mediaId non · conteneur mkv · natif luna indisponible · sauts non demandés 0",
  );
  expect(line?.textContent).not.toContain("Test MKV");
  tracks.push(track("de", "DE"));
  tracks.dispatch("addtrack");
  expect(document.querySelector(".player-diagnostic")?.textContent).toContain(
    "audio 3 [main/fr, main/en, main/de]",
  );
});

test("the player chrome and panels speak the English interface", async () => {
  setLocale("en");
  try {
    const { press } = mounted([track("fr", "FR", true)], {
      audio: "fr",
      subtitles: "off",
    });
    await vi.advanceTimersByTimeAsync(50);
    press("ok");
    expect(focused()).toBe("Pause");
    press("ok");
    expect(focused()).toBe("Resume");
    press("right");
    press("right");
    expect(focused()).toBe("Subtitles");
    press("ok");
    const panel = document.querySelector(".player-panel")!;
    expect(panel.querySelector("h2")?.textContent).toBe("Subtitles");
    expect(focused()).toBe("Turn off");
    expect(panel.textContent).toContain("Black background");
  } finally {
    setLocale("fr");
  }
});

test("audio tracks announced after metadata can start playback", async () => {
  const tracks = notifying<AudioTrack>([]);
  const { play, video } = mounted(tracks);
  expect(play).not.toHaveBeenCalled();
  tracks.push(track("fr", "FR"));
  tracks.dispatch("addtrack");
  await vi.advanceTimersByTimeAsync(50);
  expect(play).toHaveBeenCalledOnce();
  expect(video.muted).toBe(false);
});

test("pausing a pending Resume is not a terminal playback failure", async () => {
  const { play, screen, press, setPaused } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  press("ok");
  press("ok");
  let abortResume!: (error: DOMException) => void;
  play.mockImplementationOnce(() => {
    setPaused(false);
    return new Promise<void>((_resolve, reject) => {
      abortResume = reject;
    });
  });
  press("ok");
  press("ok");
  abortResume(new DOMException("Paused by the test", "AbortError"));
  await vi.advanceTimersByTimeAsync(0);
  expect(
    screen.element.querySelector<HTMLElement>(".player-opening")?.hidden,
  ).toBe(true);
  expect(focused()).toBe("Reprendre");
});

test("Resume buffers with a fresh watchdog after a paused seek", async () => {
  const { play, video, press, seeked, setPaused } = mounted([
    track("fr", "FR", true),
  ]);
  await vi.advanceTimersByTimeAsync(50);
  press("ok");
  press("ok");
  press("down");
  press("right");
  press("ok");
  seeked(10);
  press("up");
  expect(focused()).toBe("Reprendre");
  play.mockImplementationOnce(() => {
    setPaused(false);
    video.dispatchEvent(new Event("waiting"));
    return new Promise<void>(() => {});
  });
  press("ok");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(focused()).toBe("Réessayer");
});

test("OK reveals controls without pausing, skips once and Back unwinds each layer", async () => {
  const fr = track("fra", "FR");
  const en = track("eng", "EN", true);
  const { app, video, play, pause, press, seeked } = mounted([en, fr]);
  await vi.advanceTimersByTimeAsync(50);
  expect(play).toHaveBeenCalledOnce();
  expect([fr.enabled, en.enabled]).toEqual([true, false]);
  expect(document.activeElement).toBe(video);
  press("ok");
  expect(focused()).toBe("Pause");
  expect(pause).not.toHaveBeenCalled();
  press("down");
  press("right");
  press("ok");
  expect(video.currentTime).toBe(10);
  seeked(10);
  press("red");
  expect(focused()).toBe("FR");
  press("up");
  press("ok");
  await vi.advanceTimersByTimeAsync(50);
  expect([fr.enabled, en.enabled]).toEqual([false, true]);
  press("back");
  expect(focused()).toBe("Audio");
  press("back");
  expect(document.activeElement).toBe(video);
  press("back");
  expect(app.stack.depth).toBe(1);
  expect(focused()).toBe("Lire");
  expect(video.getAttribute("src")).toBeNull();
});

test("Left and Right on the video prepare one jump that seeks when presses stop", async () => {
  const { screen, video, press, seeked } = mounted([track("fr", "FR", true)]);
  Object.defineProperty(video, "seekable", {
    get: () => ({ length: 1, start: () => 0, end: () => 7200 }),
  });
  await vi.advanceTimersByTimeAsync(50);
  const progress = screen.element.querySelector(".player-progress")!;
  const label = () =>
    screen.element.querySelector(".player-scrub")?.textContent;
  press("right");
  expect(document.activeElement).toBe(progress);
  expect(label()).toBe("0:10+0:10");
  await vi.advanceTimersByTimeAsync(300);
  press("right");
  expect(label()).toBe("0:20+0:20");
  expect(video.currentTime).toBe(0);
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(20);
  seeked(20);
  expect(progress.classList.contains("is-scrubbing")).toBe(false);
  // A held key moves further the longer it is held, and still seeks only once.
  press("right");
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(100);
    press("right", true);
  }
  expect(label()).toBe("5:50+5:30");
  expect(video.currentTime).toBe(20);
  // OK seeks at once; Back first drops a pending target, then hides the controls.
  press("ok");
  expect(video.currentTime).toBe(350);
  seeked(350);
  press("left");
  press("back");
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(350);
  expect(progress.classList.contains("is-scrubbing")).toBe(false);
  press("back");
  expect(document.activeElement).toBe(video);
});

test("a turn the other way restarts at the base step, and presses that cancel out never seek", async () => {
  const { screen, video, press, seeked } = mounted([track("fr", "FR", true)]);
  Object.defineProperty(video, "seekable", {
    get: () => ({ length: 1, start: () => 0, end: () => 7200 }),
  });
  await vi.advanceTimersByTimeAsync(50);
  const progress = screen.element.querySelector(".player-progress")!;
  const label = () =>
    screen.element.querySelector(".player-scrub")?.textContent;
  press("right");
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(100);
    press("right", true);
  }
  expect(label()).toBe("5:30+5:30");
  expect(progress.getAttribute("aria-valuenow")).toBe("5");
  await vi.advanceTimersByTimeAsync(100);
  press("left");
  expect(label()).toBe("5:20+5:20");
  press("ok");
  expect(video.currentTime).toBe(320);
  seeked(320);
  // Playback moves on while Right then Left bring the target back to its start.
  press("right");
  video.currentTime = 321;
  await vi.advanceTimersByTimeAsync(300);
  press("left");
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(321);
});

test("where the TV sends keyup, a held arrow seeks once on release even with a late first repeat", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  const keyup = (key: string) =>
    document.dispatchEvent(new KeyboardEvent("keyup", { key }));
  keyup("Enter");
  press("right");
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(0);
  press("right", true);
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(0);
  keyup("ArrowRight");
  await vi.advanceTimersByTimeAsync(200);
  expect(video.currentTime).toBe(20);
});

test("releasing the other arrow does not end a hold on the pending direction", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  const keyup = (key: string) =>
    document.dispatchEvent(new KeyboardEvent("keyup", { key }));
  keyup("Enter");
  video.currentTime = 30;
  press("right");
  press("left");
  press("left", true);
  keyup("ArrowRight");
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(30);
  keyup("ArrowLeft");
  await vi.advanceTimersByTimeAsync(200);
  expect(video.currentTime).toBe(20);
});

test("a jump back asked for just before the end plays from there once the presses stop", async () => {
  const { video, press, setPaused } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 119.8;
  press("left");
  // A media element that ends is paused.
  video.currentTime = 120;
  setPaused(true);
  video.dispatchEvent(new Event("ended"));
  expect(video.currentTime).toBe(120);
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(109.8);
  expect(video.paused).toBe(false);
  expect(document.body.textContent).not.toContain("Revoir");
});

test("playback ending under a jump that nets no movement shows the end", async () => {
  const { video, press, play } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 115;
  press("left");
  await vi.advanceTimersByTimeAsync(300);
  press("right");
  video.currentTime = 120;
  video.dispatchEvent(new Event("ended"));
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(120);
  expect(play).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("Revoir");
});

test("Back on a jump pending when playback ended shows the end", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 119.8;
  press("left");
  video.currentTime = 120;
  video.dispatchEvent(new Event("ended"));
  press("back");
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(120);
  expect(document.body.textContent).toContain("Revoir");
});

test("a tap just after releasing a held arrow moves the target by the base step", async () => {
  const { screen, video, press } = mounted([track("fr", "FR", true)]);
  Object.defineProperty(video, "seekable", {
    get: () => ({ length: 1, start: () => 0, end: () => 7200 }),
  });
  await vi.advanceTimersByTimeAsync(50);
  const label = () =>
    screen.element.querySelector(".player-scrub")?.textContent;
  press("right");
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(100);
    press("right", true);
  }
  expect(label()).toBe("5:30+5:30");
  document.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight" }));
  await vi.advanceTimersByTimeAsync(50);
  press("right");
  expect(label()).toBe("5:40+5:40");
});

test("a target left in a gap of the seekable ranges seeks to the nearest reachable time", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 20;
  press("right");
  Object.defineProperty(video, "seekable", {
    get: () => ({
      length: 2,
      start: (i: number) => [0, 40][i],
      end: (i: number) => [25, 120][i],
    }),
  });
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(25);
});

test("Right carries the requested time across a gap in the seekable ranges", async () => {
  const { screen, video, press } = mounted([track("fr", "FR", true)]);
  Object.defineProperty(video, "seekable", {
    get: () => ({
      length: 2,
      start: (i: number) => [0, 40][i],
      end: (i: number) => [25, 120][i],
    }),
  });
  await vi.advanceTimersByTimeAsync(50);
  const label = () =>
    screen.element.querySelector(".player-scrub")?.textContent;
  video.currentTime = 20;
  press("right");
  expect(label()).toBe("0:25+0:05");
  await vi.advanceTimersByTimeAsync(300);
  press("right");
  expect(label()).toBe("0:40+0:20");
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(40);
});

test("a jump resolves its requested time against the ranges of the moment it seeks", async () => {
  const { screen, video, press } = mounted([track("fr", "FR", true)]);
  let gap = true;
  Object.defineProperty(video, "seekable", {
    get: () =>
      gap
        ? {
            length: 2,
            start: (i: number) => [0, 40][i],
            end: (i: number) => [25, 120][i],
          }
        : { length: 1, start: () => 0, end: () => 120 },
  });
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 20;
  press("right");
  expect(screen.element.querySelector(".player-scrub")?.textContent).toBe(
    "0:25+0:05",
  );
  gap = false;
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(30);
});

test("a jump past the end of what is reachable seeks there if the range grows first", async () => {
  const { screen, video, press } = mounted([track("fr", "FR", true)]);
  let end = 25;
  Object.defineProperty(video, "seekable", {
    get: () => ({ length: 1, start: () => 0, end: () => end }),
  });
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 20;
  press("right");
  expect(screen.element.querySelector(".player-scrub")?.textContent).toBe(
    "0:25+0:05",
  );
  end = 120;
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(30);
});

test("a jump asked for during a seek waits for it to land, then seeks once", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  const writes: number[] = [];
  let time = 0;
  Object.defineProperty(video, "currentTime", {
    get: () => time,
    set: (value: number) => {
      time = value;
      writes.push(value);
    },
  });
  press("right");
  await vi.advanceTimersByTimeAsync(600);
  expect(writes).toEqual([10]);
  press("right");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(writes).toEqual([10]);
  video.dispatchEvent(new Event("seeked"));
  await vi.advanceTimersByTimeAsync(600);
  expect(writes).toEqual([10, 20]);
});

test("controls stay up while focus moves without the remote, and arrows restore the timeline", async () => {
  const { screen, video, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  const chrome = screen.element.querySelector<HTMLElement>(".player-chrome")!;
  const progress =
    screen.element.querySelector<HTMLElement>(".player-progress")!;
  press("ok");
  await vi.advanceTimersByTimeAsync(4_000);
  video.currentTime = 4;
  video.dispatchEvent(new Event("timeupdate"));
  // Tab onto the timeline restarts the five seconds.
  progress.focus();
  await vi.advanceTimersByTimeAsync(4_000);
  expect(chrome.hidden).toBe(false);
  // A click on the video takes focus; the next arrow puts it back on the timeline.
  video.focus();
  press("right");
  expect(document.activeElement).toBe(progress);
});

test("a jump clamped at the start still rewinds", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 0.3;
  press("left");
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(0);
});

test("a jump the player refuses after the end stays on the error", async () => {
  const { video, press, play } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 119.8;
  press("left");
  Object.defineProperty(video, "currentTime", {
    get: () => 120,
    set: () => {
      throw new DOMException("refused", "InvalidStateError");
    },
  });
  video.dispatchEvent(new Event("ended"));
  await vi.advanceTimersByTimeAsync(600);
  expect(document.body.textContent).toContain(
    "Le saut a été refusé par le lecteur.",
  );
  expect(play).toHaveBeenCalledOnce();
});

test("arrows on a video that cannot seek keep the controls up while pressed", async () => {
  const { screen, video, press } = mounted([track("fr", "FR", true)]);
  Object.defineProperty(video, "seekable", {
    get: () => ({ length: 0, start: () => 0, end: () => 0 }),
  });
  await vi.advanceTimersByTimeAsync(50);
  const chrome = screen.element.querySelector<HTMLElement>(".player-chrome")!;
  press("ok");
  press("down");
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(3_000);
    press("right");
  }
  expect(chrome.hidden).toBe(false);
  expect(document.body.textContent).toContain(
    "Le saut n’est pas disponible pour cette vidéo.",
  );
});

test("the controls hide after 5 s of playback but stay while paused", async () => {
  const { screen, video, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  const chrome = screen.element.querySelector<HTMLElement>(".player-chrome")!;
  press("ok");
  await vi.advanceTimersByTimeAsync(4_000);
  video.currentTime = 4;
  video.dispatchEvent(new Event("timeupdate"));
  press("right");
  expect(focused()).toBe("Audio");
  await vi.advanceTimersByTimeAsync(4_999);
  expect(chrome.hidden).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(chrome.hidden).toBe(true);
  expect(document.activeElement).toBe(video);
  press("ok");
  expect(focused()).toBe("Pause");
  press("ok");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(chrome.hidden).toBe(false);
  expect(focused()).toBe("Reprendre");
  // Resuming with a pointer click still lets the controls fade out.
  (document.activeElement as HTMLElement).click();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(chrome.hidden).toBe(true);
});

test("Reprendre behind a slow seek still lets the controls fade out once playing", async () => {
  const { screen, video, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  const chrome = screen.element.querySelector<HTMLElement>(".player-chrome")!;
  const writes: number[] = [];
  let time = 0;
  Object.defineProperty(video, "currentTime", {
    get: () => time,
    set: (value: number) => {
      time = value;
      writes.push(value);
    },
  });
  press("ok");
  press("ok");
  expect(focused()).toBe("Reprendre");
  press("down");
  press("right");
  await vi.advanceTimersByTimeAsync(600);
  expect(writes).toEqual([10]);
  press("right");
  press("up");
  expect(focused()).toBe("Reprendre");
  // The next jump, and so the resume, waits for a seek that takes six seconds.
  press("ok");
  await vi.advanceTimersByTimeAsync(6_000);
  expect(video.paused).toBe(true);
  video.dispatchEvent(new Event("seeked"));
  await vi.advanceTimersByTimeAsync(200);
  expect(writes).toEqual([10, 20]);
  expect(video.paused).toBe(false);
  video.dispatchEvent(new Event("seeked"));
  await vi.advanceTimersByTimeAsync(5_000);
  expect(chrome.hidden).toBe(true);
});

test.each([
  {
    name: "no default starts on the first main track",
    prefs: "en",
    tracks: () => [track("es", "ES"), track("fr", "FR", true)],
    expected: "ES",
    notice: "Anglais indisponible au démarrage : ES a été choisie.",
  },
  {
    name: "the first track marked default wins over list order",
    prefs: "en",
    tracks: () => [
      track("es", "ES"),
      { ...track("fr", "FR"), default: true },
      { ...track("de", "DE"), default: true },
    ],
    expected: "FR",
    notice: "Anglais indisponible au démarrage : FR a été choisie.",
  },
  {
    name: "several preferred tracks start on the first of them",
    prefs: "fr",
    tracks: () => [
      track("es", "ES"),
      track("fr", "FR VF"),
      track("fr", "FR VFQ"),
    ],
    expected: "FR VF",
    notice: "",
  },
  {
    name: "a track of unknown language does not hold up the start",
    prefs: "en",
    tracks: () => [track("", "Piste A"), track("es", "ES")],
    expected: "Piste A",
    notice: "Anglais indisponible au démarrage : Piste A a été choisie.",
  },
] as const)(
  "several main audio tracks start at once: $name",
  async ({ prefs, tracks, expected, notice }) => {
    const list = tracks();
    const { play, video } = mounted([...list], {
      audio: prefs,
      subtitles: "off",
    });
    await vi.advanceTimersByTimeAsync(50);
    expect(play).toHaveBeenCalledOnce();
    expect(video.muted).toBe(false);
    expect(list.filter((t) => t.enabled).map((t) => t.label)).toEqual([
      expected,
    ]);
    expect(document.querySelector(".player-notice")?.textContent ?? "").toBe(
      notice,
    );
  },
);

test("retrying a pre-play timeout retires the old media element before accepting audio", async () => {
  let enabled = false;
  const fr = {
    ...track("fr", "FR"),
    get enabled() {
      return enabled;
    },
    set enabled(_value) {},
  };
  const { app, play, video, press } = mounted([fr]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(focused()).toBe("Réessayer");
  expect(play).not.toHaveBeenCalled();
  press("ok");
  const retryVideo = app.stack.top?.element.querySelector("video");
  expect(retryVideo).toBeDefined();
  expect(retryVideo).not.toBe(video);
  enabled = true;
  await vi.advanceTimersByTimeAsync(50);
  expect(play).not.toHaveBeenCalled();
  expect(retryVideo?.muted).toBe(true);
  press("back");
  expect(focused()).toBe("Lire");
});

test("a startup retry waits for the requested audio after another track arrives", async () => {
  const { app, press } = mounted([Object.freeze(track("fr", "FR"))]);
  expect(focused()).toBe("Réessayer");
  press("ok");

  const video = app.stack.top!.element.querySelector("video")!;
  const en = track("en", "EN", true);
  const tracks = notifying([en]);
  const { play } = stubMedia(video, tracks);
  video.dispatchEvent(new Event("loadedmetadata"));
  await vi.advanceTimersByTimeAsync(9_000);
  expect(focused()).toBe("Annuler");
  expect(play).not.toHaveBeenCalled();
  expect(video.muted).toBe(true);

  const fr = track("fr", "FR");
  tracks.push(fr);
  tracks.dispatch("addtrack");
  await vi.advanceTimersByTimeAsync(50);
  expect(play).toHaveBeenCalledOnce();
  expect([en.enabled, fr.enabled]).toEqual([false, true]);
});

test("a startup retry lets the viewer choose again if its audio identity is ambiguous", async () => {
  const { app, press } = mounted([Object.freeze(track("fr", "FR"))]);
  press("ok");

  const video = app.stack.top!.element.querySelector("video")!;
  const first = track("fr", "FR", true);
  const second = track("fr", "FR");
  const { play } = stubMedia(video, [first, second]);
  video.dispatchEvent(new Event("loadedmetadata"));
  expect(focused()).toBe("FR · piste 1");
  await vi.advanceTimersByTimeAsync(12_000);
  expect(play).not.toHaveBeenCalled();
  expect(video.muted).toBe(true);
  press("down");
  expect(focused()).toBe("FR · piste 2");
  press("ok");
  await vi.advanceTimersByTimeAsync(50);
  expect(play).toHaveBeenCalledOnce();
  expect([first.enabled, second.enabled]).toEqual([false, true]);
});

test("a missing audio confirmation times out at 5 s without stealing focus", async () => {
  let accept = false;
  let enabled = false;
  const en = {
    ...track("en", "EN"),
    get enabled() {
      return enabled;
    },
    set enabled(value) {
      if (accept) enabled = value;
    },
  };
  const { screen, press } = mounted([track("fr", "FR", true), en]);
  await vi.advanceTimersByTimeAsync(50);
  press("red");
  press("down");
  press("ok");
  await vi.advanceTimersByTimeAsync(2000);
  press("back");
  press("right");
  expect(focused()).toBe("Sous-titres");
  await vi.advanceTimersByTimeAsync(2999);
  expect(screen.element.querySelector(".player-notice")?.textContent).toContain(
    "en cours",
  );
  await vi.advanceTimersByTimeAsync(1);
  expect(focused()).toBe("Sous-titres");
  expect(screen.element.querySelector(".player-notice")?.textContent).toContain(
    "non confirmé après 5 s",
  );
  press("red");
  expect(focused()).toBe("Réessayer");
  accept = true;
  press("ok");
  await vi.advanceTimersByTimeAsync(50);
  expect(en.enabled).toBe(true);
  expect(
    document.querySelector(".player-panel [aria-pressed='true']")?.textContent,
  ).toBe("EN");
});

test("the audio panel distinguishes identical labels with known languages", async () => {
  const fr = track("fr", "Stereo");
  const en = track("en", "Stereo");
  const { press } = mounted([fr, en]);
  await vi.advanceTimersByTimeAsync(50);
  press("red");
  expect(focused()).toBe("Stereo · Français");
  press("down");
  expect(focused()).toBe("Stereo · Anglais");
  press("ok");
  await vi.advanceTimersByTimeAsync(50);
  expect([fr.enabled, en.enabled]).toEqual([false, true]);
});

test("late audio changes clear stale confirmation without confirming an expired request", async () => {
  const fr = track("fr", "FR");
  let englishEnabled = false;
  const en = {
    ...track("en", "EN"),
    get enabled() {
      return englishEnabled;
    },
    set enabled(_value) {},
  };
  const tracks = notifying([fr, en]);
  const { press } = mounted(tracks);
  const selected = () =>
    document.querySelector(".player-panel [aria-pressed='true']");
  await vi.advanceTimersByTimeAsync(50);
  press("red");
  press("down");
  press("ok");
  fr.enabled = true;
  await vi.advanceTimersByTimeAsync(5000);
  expect(focused()).toBe("Réessayer");
  press("back");
  expect(selected()?.textContent).toBe("FR");

  fr.enabled = false;
  englishEnabled = true;
  tracks.dispatch("change");
  expect(selected()).toBeNull();
  expect(focused()).toBe("FR");
});

test("the open audio panel shows late tracks without moving focus to the new choice", async () => {
  const tracks = notifying([track("en", "EN")]);
  const fr = track("fr", "FR");
  const { press } = mounted(tracks);
  await vi.advanceTimersByTimeAsync(50);
  press("red");
  expect(focused()).toBe("EN");
  tracks.unshift(fr);
  tracks.dispatch("addtrack");
  expect(focused()).toBe("EN");
  press("up");
  expect(focused()).toBe("FR");
  press("ok");
  await vi.advanceTimersByTimeAsync(50);
  expect(fr.enabled).toBe(true);
  tracks.shift();
  tracks.dispatch("removetrack");
  expect(focused()).toBe("EN");
});

test("a confirmed manual switch clears the startup fallback notice", async () => {
  const tracks = notifying([track("en", "EN")]);
  const { screen, press } = mounted(tracks);
  const notice = () =>
    screen.element.querySelector(".player-notice")?.textContent;
  await vi.advanceTimersByTimeAsync(50);
  expect(notice()).toContain("Français indisponible");

  const fr = track("fr", "FR");
  tracks.push(fr);
  press("red");
  press("down");
  press("ok");
  await vi.advanceTimersByTimeAsync(50);
  expect(fr.enabled).toBe(true);
  press("back");
  expect(notice()).not.toContain("Français indisponible");
});

function embedded(language: string, text: string) {
  return Object.assign(new EventTarget(), {
    kind: "subtitles",
    language,
    label: language.toUpperCase(),
    mode: "disabled",
    cues: [{ startTime: 10, endTime: 12, text }],
  }) as unknown as TextTrack;
}

test("a fresh player restores confirmed choices, including Off, before carried or default languages", async () => {
  const defaults = { audio: "fr", subtitles: "fr" } as const;
  const initial = mounted([track("fr", "FR"), track("en", "EN")], defaults, {
    remember: true,
    embedded: [
      embedded("fr", "Default French"),
      embedded("en", "Chosen English"),
    ],
  });
  await vi.advanceTimersByTimeAsync(50);
  initial.press("red");
  initial.press("down");
  initial.press("ok");
  await vi.advanceTimersByTimeAsync(50);
  initial.press("back");
  initial.press("green");
  initial.press("down");
  initial.press("ok");
  initial.press("back");
  initial.seeked(10);
  expect(initial.caption().textContent).toBe("Chosen English");
  initial.app.stack.dismiss(initial.screen);

  const carried = {
    audio: { language: "fr", kind: "main", label: "FR" },
    subtitles: { language: "fr", kind: "web:subtitles", label: "FR" },
  };
  const en = track("eng", "EN");
  const replay = mounted([en, track("fr", "FR")], defaults, {
    remember: true,
    embedded: [
      embedded("en", "Remembered English"),
      embedded("fr", "Default French"),
    ],
    item: { trackIntent: carried },
  });
  await vi.advanceTimersByTimeAsync(50);
  expect(replay.play).toHaveBeenCalledOnce();
  expect(en.enabled).toBe(true);
  replay.seeked(10);
  expect(replay.caption().textContent).toBe("Remembered English");
  replay.press("green");
  replay.press("up");
  expect(focused()).toBe("Désactiver");
  replay.press("ok");
  replay.app.stack.dismiss(replay.screen);

  const again = mounted([track("fr", "FR"), track("en", "EN")], defaults, {
    remember: true,
    embedded: [embedded("fr", "Not drawn"), embedded("en", "Not drawn")],
    item: { trackIntent: carried },
  });
  await vi.advanceTimersByTimeAsync(50);
  again.seeked(10);
  expect(again.caption().hidden).toBe(true);
  expect(
    readTrackIntent(again.app.storage, again.app.account!.scope, watch)
      ?.subtitles,
  ).toBeNull();
});

test("ambiguous or absent remembered tracks use D3 without saving the automatic fallback", async () => {
  const { app } = fixture;
  const scope = app.account!.scope;
  const saved = {
    audio: { language: "en", kind: "main", label: "Original" },
    subtitles: { language: "en", kind: "web:subtitles", label: "EN" },
  };
  expect(saveTrackIntent(app.storage, scope, watch, saved)).toBe(true);
  const french = track("fr", "FR");
  const german = track("de", "DE");
  const { caption, play, seeked } = mounted(
    [track("en", "Original"), french, track("eng", "Original"), german],
    { audio: "fr", subtitles: "fr" },
    {
      remember: true,
      embedded: [
        embedded("fr", "Default French"),
        embedded("de", "Carried German"),
      ],
      item: {
        trackIntent: {
          audio: { language: "de", kind: "main", label: "DE" },
          subtitles: { language: "de", kind: "web:subtitles", label: "DE" },
        },
      },
    },
  );
  await vi.advanceTimersByTimeAsync(50);
  expect(play).toHaveBeenCalledOnce();
  expect(french.enabled).toBe(true);
  expect(german.enabled).toBe(false);
  seeked(10);
  expect(caption().textContent).toBe("Default French");
  expect(readTrackIntent(app.storage, scope, watch)).toEqual(saved);
});

test("an audio selection that times out is not saved as a manual choice", async () => {
  const fr = track("fr", "FR");
  const noAck: AudioTrack = {
    language: "en",
    kind: "main",
    label: "EN",
    get enabled() {
      return false;
    },
    set enabled(_value: boolean) {},
  };
  const { app, press } = mounted([fr, noAck], undefined, { remember: true });
  await vi.advanceTimersByTimeAsync(50);
  press("red");
  press("down");
  press("ok");
  await vi.advanceTimersByTimeAsync(5000);
  expect(focused()).toBe("Réessayer");
  expect(
    readTrackIntent(app.storage, app.account!.scope, watch),
  ).toBeUndefined();
});

test("an automatic startup track is not saved as the viewer's choice", async () => {
  const { app, play } = mounted(
    [track("en", "EN"), track("de", "DE")],
    undefined,
    { remember: true },
  );
  await vi.advanceTimersByTimeAsync(50);
  expect(play).toHaveBeenCalledOnce();
  expect(
    readTrackIntent(app.storage, app.account!.scope, watch),
  ).toBeUndefined();
});

test("a failed subtitle preference write leaves the confirmed Off choice active for this playback", async () => {
  const { app, caption, press, seeked } = mounted(
    [track("fr", "FR")],
    { audio: "fr", subtitles: "fr" },
    { remember: true, embedded: [embedded("fr", "Default French")] },
  );
  await vi.advanceTimersByTimeAsync(50);
  seeked(10);
  expect(caption().textContent).toBe("Default French");
  vi.spyOn(app.storage, "setItem").mockImplementationOnce(() => {
    throw new DOMException("denied", "QuotaExceededError");
  });
  press("green");
  press("up");
  press("ok");
  expect(
    app.stack.top?.element.querySelector(".player-panel [role=status]")
      ?.textContent,
  ).toBe("Sous-titres : choix non mémorisé.");
  expect(caption().hidden).toBe(true);
  expect(
    readTrackIntent(app.storage, app.account!.scope, watch),
  ).toBeUndefined();
});

test("an announced duplicate carried subtitle stays ambiguous with only one ready track", async () => {
  const duplicate = embedded("en", "Not ready");
  Object.defineProperty(duplicate, "cues", { value: null });
  const { caption, seeked } = mounted(
    [track("fr", "FR")],
    { audio: "fr", subtitles: "fr" },
    {
      embedded: [
        embedded("fr", "Default French"),
        embedded("en", "Ambiguous English"),
        duplicate,
      ],
      item: {
        trackIntent: {
          subtitles: { language: "en", label: "EN", kind: "web:subtitles" },
        },
      },
    },
  );
  await vi.advanceTimersByTimeAsync(50);
  seeked(10);
  expect(caption().textContent).toBe("Default French");
});

test.each([false, true])(
  "late carried text can replace the automatic fallback but not a manual Off (%s)",
  async (manualOff) => {
    const fr = embedded("fr", "Default French");
    const en = embedded("en", "Carried English");
    const cues = en.cues;
    Object.defineProperty(en, "cues", { configurable: true, value: null });
    const { caption, press, seeked } = mounted(
      [track("fr", "FR")],
      { audio: "fr", subtitles: "fr" },
      {
        embedded: [fr, en],
        item: {
          trackIntent: {
            subtitles: { language: "en", label: "EN", kind: "web:subtitles" },
          },
        },
      },
    );
    await vi.advanceTimersByTimeAsync(50);
    seeked(10);
    expect(caption().textContent).toBe("Default French");
    if (manualOff) {
      press("green");
      press("up");
      press("ok");
      press("back");
    }
    Object.defineProperty(en, "cues", { value: cues });
    en.dispatchEvent(new Event("cuechange"));
    expect(caption().textContent).toBe(manualOff ? "" : "Carried English");
  },
);

test("an arriving embedded subtitle does not move focus off the chosen external option", async () => {
  const tracks = notifying<TextTrack>([]);
  const sidecar = {
    language: "en",
    format: "vtt" as const,
    url: `${fixture.fake.origin}/fixture/en.vtt`,
  };
  vi.stubGlobal(
    "fetch",
    async () => new Response("WEBVTT\n\n00:10.000 --> 00:12.000\nSidecar EN"),
  );
  const { press, caption, seeked } = mounted(
    [track("fr", "FR")],
    { audio: "fr", subtitles: "off" },
    {
      embedded: tracks,
      textSources: { status: "listed", eligible: [sidecar], ineligible: 0 },
    },
  );
  await vi.advanceTimersByTimeAsync(50);
  press("green");
  press("down");
  expect(focused()).toBe("Anglais · fichier externe");
  tracks.push(embedded("fr", "Embedded FR"));
  tracks.dispatch("addtrack");
  expect(focused()).toBe("Anglais · fichier externe");
  press("ok");
  await vi.advanceTimersByTimeAsync(0);
  press("back");
  seeked(10);
  expect(caption().textContent).toBe("Sidecar EN");
});

test.each([false, true])(
  "late text readiness respects manual Off (%s)",
  async (off) => {
    const tracks = notifying<TextTrack>([]);
    const { caption, press, seeked } = mounted(
      [track("fr", "FR", true)],
      { audio: "fr", subtitles: "fr" },
      { embedded: tracks },
    );
    await vi.advanceTimersByTimeAsync(50);
    if (off) {
      press("green");
      press("ok");
      press("back");
    }
    const fr = embedded("fr", "Late embedded FR");
    const ready = fr.cues;
    Object.defineProperty(fr, "cues", { configurable: true, value: null });
    tracks.push(fr);
    tracks.dispatch("addtrack");
    seeked(10);
    expect(caption().hidden).toBe(true);
    Object.defineProperty(fr, "cues", { value: ready });
    fr.dispatchEvent(new Event("cuechange"));
    expect(caption().textContent).toBe(off ? "" : "Late embedded FR");
  },
);

test("an embedded cue replacement refreshes a paused caption even at the same cue count", async () => {
  const fr = embedded("fr", "Original FR");
  const { caption, press, seeked, video } = mounted(
    [track("fr", "FR", true)],
    { audio: "fr", subtitles: "fr" },
    { embedded: [fr] },
  );
  await vi.advanceTimersByTimeAsync(50);
  press("ok");
  press("ok");
  seeked(10);
  expect(caption().textContent).toBe("Original FR");

  video.currentTime = 20;
  Object.defineProperty(fr, "cues", {
    value: [{ startTime: 20, endTime: 22, text: "Replacement FR" }],
  });
  fr.dispatchEvent(new Event("cuechange"));
  expect(video.paused).toBe(true);
  expect(caption().textContent).toBe("Replacement FR");
  seeked(10);
  expect(caption().hidden).toBe(true);
});

test("an unlabelled eligible sidecar makes a missing preferred language unconfirmed", async () => {
  const { screen } = mounted(
    [track("fr", "FR", true)],
    { audio: "fr", subtitles: "fr" },
    {
      embedded: [embedded("en", "EN")],
      textSources: {
        status: "listed",
        eligible: [
          {
            language: "und",
            format: "vtt",
            url: `${fixture.fake.origin}/fixture/fr.vtt`,
          },
        ],
        ineligible: 0,
      },
    },
  );
  await vi.advanceTimersByTimeAsync(50);
  expect(screen.element.querySelector(".player-notice")?.textContent).toContain(
    "disponibilité inconnue",
  );
});

test("uses the matching sidecar over mismatched embedded text and keeps offsets local to a track", async () => {
  const en = embedded("en", "Embedded EN");
  const frFile = {
    language: "fr",
    format: "vtt" as const,
    url: `${fixture.fake.origin}/fixture/fr.vtt`,
  };
  const request = vi.fn(
    async () => new Response("WEBVTT\n\n00:10.000 --> 00:12.000\nSidecar FR"),
  );
  vi.stubGlobal("fetch", request);
  const { app, caption, press, seeked, video } = mounted(
    [track("fr", "FR", true)],
    { audio: "fr", subtitles: "fr" },
    {
      embedded: [en],
      textSources: { status: "listed", eligible: [frFile], ineligible: 0 },
    },
  );
  await vi.advanceTimersByTimeAsync(50);
  expect(request).toHaveBeenCalledOnce();
  expect(en.mode).toBe("hidden");
  seeked(10);
  expect(caption().textContent).toBe("Sidecar FR");
  press("yellow");
  press("up");
  press("ok");
  press("down");
  for (let i = 0; i < 12; i++) press("right");
  expect(app.stack.top?.element.textContent).toContain("+5,0 s");
  seeked(14.99);
  expect(caption().hidden).toBe(true);
  seeked(15);
  expect(caption().textContent).toBe("Sidecar FR");
  press("back");
  press("green");
  press("up");
  press("up");
  press("ok");
  expect(caption().hidden).toBe(true);
  press("down");
  press("down");
  press("ok");
  await vi.advanceTimersByTimeAsync(0);
  expect(caption().textContent).toBe("Sidecar FR");
  press("up");
  press("ok");
  seeked(10);
  expect(caption().textContent).toBe("Embedded EN");
  press("back");
  press("yellow");
  expect(app.stack.top?.element.textContent).toContain("Décalage : 0,0 s");
  expect(video.paused).toBe(false);
});

test("a sidecar replying after timeout cannot replace the current text", async () => {
  let reply!: (response: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          reply = resolve;
        }),
    ),
  );
  const fr = embedded("fr", "Embedded FR");
  const { screen, caption, press, seeked } = mounted(
    [track("fr", "FR", true)],
    { audio: "fr", subtitles: "fr" },
    {
      embedded: [fr],
      textSources: {
        status: "listed",
        eligible: [
          {
            language: "en",
            format: "vtt",
            url: `${fixture.fake.origin}/fixture/en.vtt`,
          },
        ],
        ineligible: 0,
      },
    },
  );
  await vi.advanceTimersByTimeAsync(50);
  seeked(10);
  expect(caption().textContent).toBe("Embedded FR");
  press("green");
  press("down");
  press("ok");
  await vi.advanceTimersByTimeAsync(4999);
  expect(focused()).toBe("Anglais · fichier externe");
  await vi.advanceTimersByTimeAsync(1);
  expect(focused()).toBe("Réessayer");
  reply(new Response("WEBVTT\n\n00:10.000 --> 00:12.000\nLate EN"));
  await vi.advanceTimersByTimeAsync(0);
  expect(caption().textContent).toBe("Embedded FR");
  expect(
    screen.element.querySelector(".player-caption")?.textContent,
  ).not.toContain("Late EN");
  press("back");
  expect(focused()).toBe("Désactiver");
});

test("Play/Pause is a pictogram, and the subtitle timing opens from the Subtitles panel", async () => {
  const { screen, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  press("ok");
  const toggle = screen.element.querySelector<HTMLElement>(".player-toggle")!;
  expect(toggle.querySelector("svg")).not.toBeNull();
  expect(
    [
      ...screen.element.querySelectorAll<HTMLElement>(
        ".player-buttons .action",
      ),
    ].map((button) => button.getAttribute("aria-label") ?? button.textContent),
  ).toEqual(["Pause", "Audio", "Sous-titres"]);
  press("ok");
  expect(focused()).toBe("Reprendre");
  expect(toggle.classList.contains("is-paused")).toBe(true);

  press("right");
  press("right");
  press("ok");
  press("down");
  expect(focused()).toBe("Décalage");
  press("ok");
  expect(document.querySelector(".player-panel h2")?.textContent).toBe(
    "Décalage",
  );
  // Back from the timing returns to Subtitles on its timing entry, then to the controls.
  press("back");
  expect(document.querySelector(".player-panel h2")?.textContent).toBe(
    "Sous-titres",
  );
  expect(focused()).toBe("Décalage");
  press("back");
  expect(document.querySelector(".player-panel")).toBeNull();
  expect(focused()).toBe("Sous-titres");

  // The yellow key still opens the timing at once; Back leaves it on Subtitles.
  press("yellow");
  expect(document.querySelector(".player-panel h2")?.textContent).toBe(
    "Décalage",
  );
  press("back");
  expect(document.querySelector(".player-panel")).toBeNull();
  expect(focused()).toBe("Sous-titres");
});

test("Reprendre on a jump back prepared as playback ended lands the jump first", async () => {
  const { screen, video, press, play, setPaused } = mounted([
    track("fr", "FR", true),
  ]);
  await vi.advanceTimersByTimeAsync(50);
  // Like a media element, play() on an ended video starts over.
  play.mockImplementation(async () => {
    if (video.currentTime >= 120) video.currentTime = 0;
    setPaused(false);
    video.dispatchEvent(new Event("playing"));
  });
  video.currentTime = 119.8;
  press("left");
  video.currentTime = 120;
  setPaused(true);
  video.dispatchEvent(new Event("ended"));
  screen.element.querySelector<HTMLElement>(".player-toggle")!.click();
  await vi.advanceTimersByTimeAsync(600);
  expect(video.currentTime).toBe(109.8);
  expect(video.paused).toBe(false);
  expect(document.body.textContent).not.toContain("Revoir");
});

function seekableRanges(video: HTMLVideoElement, ranges: () => number[][]) {
  Object.defineProperty(video, "seekable", {
    get: () => ({
      length: ranges().length,
      start: (i: number) => ranges()[i][0],
      end: (i: number) => ranges()[i][1],
    }),
  });
}

test("a prepared jump previews what the seek would reach as the ranges change", async () => {
  const { screen, video, press } = mounted([track("fr", "FR", true)]);
  let ranges = [
    [0, 20],
    [60, 120],
  ];
  seekableRanges(video, () => ranges);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 15;
  const label = () =>
    screen.element.querySelector(".player-scrub")?.textContent;
  press("right");
  expect(label()).toBe("0:20+0:05");
  ranges = [[0, 120]];
  video.dispatchEvent(new Event("timeupdate"));
  expect(label()).toBe("0:25+0:10");
});

test("taps far apart at the edge of a wide gap still cross it", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  seekableRanges(video, () => [
    [0, 20],
    [60, 120],
  ]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 20;
  for (let i = 0; i < 2; i++) {
    press("right");
    await vi.advanceTimersByTimeAsync(700);
    expect(video.currentTime).toBe(20);
  }
  press("right");
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(60);
});

test("presses that cancel out leave playback alone even if the ranges move", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  let start = 0;
  seekableRanges(video, () => [[start, 120]]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 20;
  press("right");
  press("left");
  start = 24;
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(20);
});

test("OK after a pointer moved focus off the timeline brings Play/Pause back without acting", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  expect(video.paused).toBe(false);
  press("ok");
  press("down");
  video.focus();
  press("ok");
  expect(focused()).toBe("Pause");
  expect(video.paused).toBe(false);
});

test("a jump snapped back at the end of the reachable range adds nothing to the next one", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  let end = 20;
  seekableRanges(video, () => [[0, end]]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 20;
  press("right");
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(20);
  end = 60;
  press("right");
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(30);
});

test("a turn back into a gap does not hold up the next jump back", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  seekableRanges(video, () => [
    [0, 20],
    [60, 120],
  ]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 20;
  press("right");
  press("right");
  press("left");
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(20);
  press("left");
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(10);
});

test("a jump carried across a gap applies only where it was asked for", async () => {
  const { video, press } = mounted([track("fr", "FR", true)]);
  seekableRanges(video, () => [
    [0, 20],
    [60, 120],
  ]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 20;
  press("right");
  // The TV moves past the gap by itself before the jump is resolved.
  video.currentTime = 60;
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(60);
  press("right");
  await vi.advanceTimersByTimeAsync(700);
  expect(video.currentTime).toBe(70);
});

test("the paused timeline follows a longer reachable range and a corrected duration", async () => {
  const { screen, video, press } = mounted([track("fr", "FR", true)]);
  let end = 60;
  seekableRanges(video, () => [[0, end]]);
  await vi.advanceTimersByTimeAsync(50);
  video.currentTime = 20;
  press("ok");
  press("ok");
  expect(video.paused).toBe(true);
  const times = () =>
    [...screen.element.querySelectorAll(".player-time")].map(
      ({ textContent }) => textContent,
    );
  expect(times()).toEqual(["0:20", "−0:40"]);
  end = 120;
  video.dispatchEvent(new Event("progress"));
  expect(times()).toEqual(["0:20", "−1:40"]);
  Object.defineProperty(video, "duration", { configurable: true, value: 150 });
  video.dispatchEvent(new Event("durationchange"));
  expect(times()).toEqual(["0:20", "−2:10"]);
});

test("Back from the timing returns to the subtitle list the viewer had, past a dismissed failure", async () => {
  const url = `${fixture.fake.origin}/fixture/en.vtt`;
  const { panel, press, until } = await playingAss(
    () =>
      vi.mocked(fetch).mock.calls.at(-1)![0] === url
        ? new Response("no", { status: 500 })
        : undefined,
    undefined,
    {
      status: "listed",
      eligible: [{ language: "en", format: "vtt", url }],
      ineligible: 0,
    },
  );
  await until(1.5);
  press("green");
  for (let i = 0; i < 10 && focused() !== "Anglais · fichier externe"; i++)
    press("up");
  expect(focused()).toBe("Anglais · fichier externe");
  press("ok");
  await until(12);
  expect(focused()).toBe("Réessayer");
  press("back");
  for (let i = 0; i < 10 && !focused()?.startsWith("Décalage"); i++)
    press("down");
  press("ok");
  expect(panel()).toContain("Gauche : trop tard");
  press("back");
  expect(focused()).toMatch(/^Décalage/);
});

/** Moves to an entry of the open panel by its label. */
function reach(press: (key: "up" | "down") => unknown, label: string) {
  for (let i = 0; i < 12; i++) press("up");
  for (let i = 0; i < 12 && !focused()?.startsWith(label); i++) press("down");
  expect(focused()).toContain(label);
}

test("size and background restyle Sofaly's text at once, are kept for the next title, and never wake the TV's text", async () => {
  const { app, caption, commands, press, screen, until } = await playingAss();
  await until(9);
  expect(caption().textContent).toBe("L2");
  expect(caption().className).toBe("player-caption is-medium");

  press("green");
  reach(press, "Taille");
  expect(focused()).toBe("TailleMoyenne");
  press("ok");
  expect(document.querySelector(".player-panel h2")?.textContent).toBe(
    "Taille",
  );
  expect(focused()).toBe("Moyenne");
  press("down");
  press("ok");
  expect(caption().className).toBe("player-caption is-large");
  expect(focused()).toBe("Grande");
  expect(document.activeElement?.getAttribute("aria-pressed")).toBe("true");
  press("back");
  expect(focused()).toBe("TailleGrande");

  press("down");
  expect(focused()).toBe("Fond noirActivé");
  press("ok");
  expect(focused()).toBe("Fond noirDésactivé");
  expect(document.activeElement?.getAttribute("aria-checked")).toBe("false");
  expect(caption().className).toBe("player-caption is-large is-bare");
  expect(caption().textContent).toBe("L2");
  await until(20);
  expect(commands()).toEqual([]);

  press("back");
  app.stack.dismiss(screen);
  const next = mounted([track("fr", "FR", true)]);
  expect(next.caption().className).toBe("player-caption is-large is-bare");
});

test("size and background go to the TV while it draws the text, which says where they stop", async () => {
  const { commands, panel, press } = await playingAss(
    undefined,
    undefined,
    undefined,
    undefined,
    "en",
  );
  await vi.advanceTimersByTimeAsync(5000);
  const before = commands().length;
  expect(commands()).toEqual(SHOW_EN);
  press("green");
  reach(press, "Taille");
  press("ok");
  expect(panel()).toContain("Petite et Moyenne y ont la même taille");
  press("down");
  press("ok");
  press("back");
  press("down");
  press("ok");
  expect(commands().slice(before)).toEqual([
    { mediaId: "_media", fontSize: 1 },
    LOOK[1],
    LOOK[2],
    { mediaId: "_media", fontSize: 1 },
    { mediaId: "_media", bgOpacity: 0 },
  ]);
  await vi.advanceTimersByTimeAsync(0);
  expect(panel()).toContain("style TV [taille 1 ok, fond 0 ok]");
});

test("a style that cannot be saved still applies to this playback and says so", async () => {
  const { app, caption, press } = mounted([track("fr", "FR", true)]);
  await vi.advanceTimersByTimeAsync(50);
  vi.spyOn(app.storage, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  press("green");
  reach(press, "Fond noir");
  press("ok");
  expect(caption().className).toBe("player-caption is-medium is-bare");
  const status = () =>
    document.querySelector('.player-panel [role="status"]')?.textContent;
  expect(status()).toBe(
    "Réglage appliqué à cette lecture, mais non enregistré.",
  );
  press("back");
  press("green");
  expect(status()).toBe("Sous-titres désactivés");
});

test("a dismissed subtitle failure does not hide that a style was not saved", async () => {
  const url = `${fixture.fake.origin}/fixture/en.vtt`;
  const { app, panel, press, until } = await playingAss(
    () =>
      vi.mocked(fetch).mock.calls.at(-1)![0] === url
        ? new Response("no", { status: 500 })
        : undefined,
    undefined,
    {
      status: "listed",
      eligible: [{ language: "en", format: "vtt", url }],
      ineligible: 0,
    },
  );
  await until(1.5);
  press("green");
  reach(press, "Anglais · fichier externe");
  press("ok");
  await until(12);
  expect(focused()).toBe("Réessayer");
  press("back");
  vi.spyOn(app.storage, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  reach(press, "Fond noir");
  press("ok");
  expect(panel()).toContain("changement impossible");
  expect(panel()).toContain("mais non enregistré");
});

test("the size panel tells the TV's limit once a track still being confirmed is shown", async () => {
  const { app, panel, press, until } = await playingAss();
  await until(9);
  press("green");
  reach(press, "Anglais");
  press("ok");
  reach(press, "Taille");
  press("ok");
  expect(focused()).toBe("Moyenne");
  expect(panel()).not.toContain("La TV affiche");
  await vi.advanceTimersByTimeAsync(1000);
  expect(panel()).toContain("La TV affiche ces sous-titres");
  expect(focused()).toBe("Moyenne");
  vi.spyOn(app.storage, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  press("up");
  press("ok");
  expect(focused()).toBe("Petite");
  expect(panel()).toContain("La TV affiche ces sous-titres");
  expect(panel()).toContain("mais non enregistré");
});
