import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mkvFile, serveMkv, track, type Line } from "./mkv-fixture";
import { mkvText } from "./mkv-text";

const SECRET = "https://host.invalid/series/user/secret/1.mkv";
const TV = [{ language: "en" }, { language: "fr" }];

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A video whose clock advances with the fake timers while it is not frozen. */
function player(offset = 0) {
  const video = { currentTime: 0, paused: false, seeking: false };
  let frozen = false;
  setInterval(() => {
    if (!video.paused && !video.seeking && !frozen) video.currentTime += 0.25;
  }, 250);
  const reader = mkvText(
    SECRET,
    video as unknown as HTMLVideoElement,
    () => offset,
  );
  const stopped = vi.fn();
  return {
    video,
    reader,
    stopped,
    freeze: (value = true) => void (frozen = value),
    open: (position = 1, tv = TV) =>
      reader.open(tv, position, () => {}, stopped),
  };
}

const every = (seconds: number, count: number, more: Partial<Line> = {}) =>
  Array.from({ length: count }, (_, i) => ({
    start: i * seconds,
    text: `L${i}`,
    ...more,
  }));
const texts = (cues: { text: string }[]) => cues.map(({ text }) => text);

test("lines are read ahead of the picture, one spaced request at a time", async () => {
  let open = 0;
  let most = 0;
  const sent: number[] = [];
  // Real episodes hold far more video than this between two lines.
  const file = mkvFile(every(10, 60, { video: 200_000 }));
  const request = serveMkv(file, async () => {
    most = Math.max(most, ++open);
    sent.push(Date.now());
    await new Promise((resolve) => setTimeout(resolve, 300));
    open--;
    return undefined;
  });
  const { reader, open: start, stopped } = player();
  start();
  expect(request).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(most).toBe(1);
  expect(reader.ready).toBe(true);
  // At 30 s the next minute is known, and nothing beyond it was requested.
  expect(texts(reader.cues)).toEqual(
    Array.from({ length: reader.cues.length }, (_, i) => `L${i}`),
  );
  expect(reader.cues[0]).toEqual({ start: 0, end: 2, text: "L0" });
  expect(reader.cues.length).toBeGreaterThanOrEqual(8);
  expect(reader.cues.length).toBeLessThanOrEqual(9);
  const gaps = sent.slice(1).map((at, i) => at - sent[i]);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(250);
  expect(gaps.slice(-3).every((gap) => gap >= 1500)).toBe(true);
  for (const [url, init] of request.mock.calls) {
    expect(url).toBe(SECRET);
    expect(init).toMatchObject({
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    const [from, to] = (init.headers as Record<string, string>).Range.slice(6)
      .split("-")
      .map(Number);
    expect(to - from).toBeLessThan(2 * 1024 * 1024);
    expect(to).toBeLessThan(Math.max(file.length, 512 * 1024));
  }
  expect(reader.detail).toMatch(
    /^ASS lu par Sofaly · fichier \[SRT, ASS\] · lignes \d+\/60 · requêtes \d+$/,
  );
  expect(stopped).not.toHaveBeenCalled();
});

test("after a jump, reading resumes at the new place without the lines in between", async () => {
  serveMkv(mkvFile(every(10, 60)));
  const { reader, open, video } = player();
  open();
  await vi.advanceTimersByTimeAsync(5000);
  video.seeking = true;
  video.currentTime = 405;
  const before = reader.cues.length;
  await vi.advanceTimersByTimeAsync(5000);
  expect(reader.cues).toHaveLength(before);
  video.seeking = false;
  await vi.advanceTimersByTimeAsync(5000);
  expect(texts(reader.cues)).toContain("L41");
  expect(texts(reader.cues)).not.toContain("L20");
  expect(reader.cues).toEqual(
    [...reader.cues].sort((a, b) => a.start - b.start),
  );
  // Going back to lines already read costs nothing.
  const { detail } = reader;
  video.currentTime = 1;
  await vi.advanceTimersByTimeAsync(1000);
  expect(reader.detail).toBe(detail);
});

test("a jump landing between two requests redirects the very next one", async () => {
  serveMkv(mkvFile(every(10, 60, { video: 200_000 })));
  const { reader, open, video } = player();
  open();
  await vi.advanceTimersByTimeAsync(5500);
  const before = texts(reader.cues);
  expect(before).not.toContain("L6");
  video.currentTime = 405;
  await vi.advanceTimersByTimeAsync(2000);
  const read = texts(reader.cues).filter((text) => !before.includes(text));
  expect(read[0]).toBe("L40");
  expect(read.every((text) => Number(text.slice(1)) >= 40)).toBe(true);
});

test("a jump cuts the wait between two requests short", async () => {
  // Wherever the jump falls in that wait, the line on screen is read at once.
  for (let phase = 0; phase < 2000; phase += 250) {
    serveMkv(mkvFile(every(10, 60, { video: 200_000 })));
    const { reader, open, video } = player();
    open();
    await vi.advanceTimersByTimeAsync(30_000 + phase);
    expect(texts(reader.cues)).not.toContain("L40");
    video.currentTime = 401;
    await vi.advanceTimersByTimeAsync(600);
    expect(texts(reader.cues)).toContain("L40");
    reader.close();
  }
});

test("the offset moves the window that is read", async () => {
  serveMkv(mkvFile(every(10, 60)));
  const { reader, open } = player(-100);
  open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(texts(reader.cues)[0]).toBe("L10");
});

test("nothing is requested while the video is paused or not advancing", async () => {
  const request = serveMkv(mkvFile(every(10, 60)));
  const { open, video, freeze, stopped } = player();
  video.paused = true;
  open();
  await vi.advanceTimersByTimeAsync(20_000);
  video.paused = false;
  freeze();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(request).not.toHaveBeenCalled();
  expect(stopped).not.toHaveBeenCalled();
});

const halted: [string, number, () => Response | Promise<Response>, string][] = [
  ["a refusal", 1, () => new Response("no", { status: 403 }), "refus 4xx"],
  [
    "a refusal once lines are shown",
    3,
    () => new Response("no", { status: 509 }),
    "refus 5xx",
  ],
  ["a whole file", 1, () => new Response("all"), "réponse non partielle"],
  [
    "another content",
    1,
    () => new Response("\0\0\0\x18ftypmp42", { status: 206 }),
    "contenu inattendu",
  ],
  [
    "a block that is not the announced one",
    3,
    () => new Response(new Uint8Array(9000), { status: 206 }),
    "contenu inattendu",
  ],
  [
    "no answer",
    2,
    () => Promise.reject(new TypeError(`Failed to fetch ${SECRET}`)),
    "sans réponse",
  ],
];

test.each(halted)(
  "%s ends the reading for good",
  async (_, position, answer, reason) => {
    // The index lies beyond the first 512 KiB, so it takes a second request.
    const file = mkvFile(every(10, 60, { video: 70_000 }));
    const request = serveMkv(file, (sent) =>
      sent === position ? answer() : undefined,
    );
    const { reader, open, stopped } = player();
    open();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledTimes(position);
    expect(stopped).toHaveBeenCalledExactlyOnceWith(true);
    expect(reader.running).toBe(false);
    expect(reader.ready).toBe(false);
    expect(reader.detail).toContain(`arrêt ${reason}`);
    expect(reader.detail).not.toMatch(/secret|host|http/);
  },
);

test("an unanswered request is dropped after 10 s", async () => {
  const request = serveMkv(
    mkvFile(every(10, 60)),
    () => new Promise<Response>(() => {}),
  );
  request.mockImplementation(
    (_url, { signal }) =>
      new Promise((_, reject) =>
        signal!.addEventListener("abort", () => reject(signal!.reason)),
      ),
  );
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
  const { open, stopped, reader } = player();
  open();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(stopped).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2000);
  expect(stopped).toHaveBeenCalledExactlyOnceWith(true);
  expect(reader.detail).toContain("arrêt sans réponse");
  timeout.mockRestore();
});

test("a video that freezes stops the reading, a short wait only holds it", async () => {
  const request = serveMkv(mkvFile(every(10, 600, { video: 70_000 })));
  const { open, freeze, stopped, reader } = player();
  open();
  await vi.advanceTimersByTimeAsync(20_000);
  freeze();
  await vi.advanceTimersByTimeAsync(2000);
  const held = request.mock.calls.length;
  await vi.advanceTimersByTimeAsync(2000);
  expect(request).toHaveBeenCalledTimes(held);
  freeze(false);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(request.mock.calls.length).toBeGreaterThan(held);
  expect(stopped).not.toHaveBeenCalled();
  freeze();
  await vi.advanceTimersByTimeAsync(6000);
  expect(stopped).toHaveBeenCalledExactlyOnceWith(true);
  expect(reader.detail).toContain("arrêt vidéo figée");
});

test.each([
  ["close together", 20_000, true],
  ["far apart", 90_000, false],
])("three short freezes %s", async (_name, apart, ends) => {
  serveMkv(mkvFile(every(10, 60, { video: 200_000 })));
  const { open, freeze, stopped, reader } = player();
  open();
  for (let i = 0; i < 3; i++) {
    expect(stopped).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(apart);
    freeze();
    await vi.advanceTimersByTimeAsync(2000);
    freeze(false);
  }
  expect(stopped).toHaveBeenCalledTimes(ends ? 1 : 0);
  expect(reader.detail.includes("arrêt vidéo saccadée")).toBe(ends);
});

test.each([
  ["another format", 0, TV, "SRT laissé à la TV"],
  [
    "a track the file does not name",
    0,
    [{ language: "" }],
    "piste non identifiée",
  ],
  [
    "an ambiguous language",
    0,
    [{ language: "fr" }, { language: "fr" }],
    "piste non identifiée",
  ],
])(
  "%s stays with the TV after one request",
  async (_, position, tv, reason) => {
    const request = serveMkv(mkvFile(every(10, 60)));
    const { reader, open, stopped } = player();
    open(position, tv);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(request).toHaveBeenCalledOnce();
    expect(stopped).toHaveBeenCalledExactlyOnceWith(false);
    expect(reader.running).toBe(false);
    expect(reader.detail).toContain(reason);
  },
);

test("a track is matched by its language when the TV lists fewer tracks", async () => {
  serveMkv(
    mkvFile(every(10, 6), [
      track(1, "S_HDMV/PGS", "eng"),
      track(2, "S_TEXT/ASS", "fre"),
    ]),
  );
  const { reader, open } = player();
  open(0, [{ language: "fr" }]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(texts(reader.cues)).toContain("L0");
});

test("closing drops the reading silently, and choosing the track again reuses what is known", async () => {
  const request = serveMkv(mkvFile(every(10, 6)));
  const { reader, open, stopped } = player();
  open();
  await vi.advanceTimersByTimeAsync(5000);
  const sent = request.mock.calls.length;
  reader.close();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(request).toHaveBeenCalledTimes(sent);
  expect(stopped).not.toHaveBeenCalled();
  open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(reader.ready).toBe(true);
  expect(texts(reader.cues)).toHaveLength(6);
  expect(request).toHaveBeenCalledTimes(sent);
});

test("the same words on overlapping layers appear once, and huge drawings are skipped", async () => {
  serveMkv(
    mkvFile([
      { start: 1, text: "Panneau" },
      { start: 2, text: "Panneau" },
      { start: 8, text: "Panneau" },
      { start: 9, text: `{\\p1}${"m 0 0 ".repeat(2000)}` },
    ]),
  );
  const { reader, open } = player();
  open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(reader.cues).toEqual([
    { start: 1, end: 4, text: "Panneau" },
    { start: 8, end: 10, text: "Panneau" },
  ]);
  expect(reader.detail).toContain("trop longues 1");
});
