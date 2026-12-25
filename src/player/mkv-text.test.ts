import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  block,
  el,
  line,
  mkvFile,
  picture,
  serveMkv,
  track,
  type Line,
} from "./mkv-fixture";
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
const refused = (status: number, headers?: HeadersInit) => () =>
  new Response("no", { status, headers });

test("a whole episode takes a few spaced requests, one at a time", async () => {
  // Real episodes hold far more video than this between two lines.
  const file = mkvFile(every(10, 144, { video: 60_000 }));
  let open = 0;
  let most = 0;
  const sent: number[] = [];
  const request = serveMkv(
    file,
    () => {
      most = Math.max(most, ++open);
      sent.push(Date.now());
      return undefined;
    },
    100,
  );
  const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, "cancel");
  cancel.mockImplementation(async () => void open--);
  const { reader, open: start, stopped, video } = player();
  start();
  expect(request).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(reader.ready).toBe(true);
  expect(reader.cues[0]).toEqual({ start: 0, end: 2, text: "L0" });
  const early = request.mock.calls.length;
  expect(early).toBe(3);
  while (video.currentTime < 1430) {
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reader.ready).toBe(true);
  }
  cancel.mockRestore();
  expect(texts(reader.cues)).toEqual(texts(every(10, 144)));
  expect(most).toBe(1);
  expect(request.mock.calls.length).toBeLessThan(10);
  for (const [i, at] of sent.entries())
    if (i) expect(at - sent[i - 1]).toBeGreaterThanOrEqual(1500);
  let last = 0;
  for (const [url, init] of request.mock.calls) {
    expect(url).toBe(SECRET);
    expect(init).toMatchObject({
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    const { Range } = init.headers as Record<string, string>;
    const [from, to] = Range.slice(6).split("-").map(Number);
    expect(to).toBeLessThan(file.length);
    // After the start and the index, each stretch continues the previous one.
    if (last) expect(from).toBe(last + 1);
    if (request.mock.calls.findIndex((call) => call[1] === init) > 1) last = to;
  }
  expect(reader.detail).toMatch(
    /^ASS lu par Sofaly · fichier \[en\/PGS, fr\/ASS\] · lignes 144\/144 · requêtes \d en \d+ s · 9 Mo$/,
  );
  expect(stopped).not.toHaveBeenCalled();
});

/** The start of an MKV whose video would follow its index, with listed places so many bytes apart. */
function heavyFile(places: number, apart: number, sized = true) {
  const parts = (from: number) =>
    Buffer.concat([
      el(0x1654ae6b, track(2, "S_TEXT/ASS", "fre")),
      el(
        0x1c53bb6b,
        ...Array.from({ length: places }, (_, i) => {
          const position = Buffer.alloc(6);
          position.writeUIntBE(from + i * apart, 0, 6);
          return el(
            0xbb,
            el(0xb3, i * 10_000),
            el(0xb7, el(0xf7, 2), el(0xf1, position)),
          );
        }),
      ),
    ]);
  const body = parts(parts(0).length);
  return Buffer.concat([
    el(0x1a45dfa3),
    sized
      ? el(0x18538067, body)
      : Buffer.concat([Buffer.from("1853806701ffffffffffffff", "hex"), body]),
  ]);
}

test("one stretch stays below 128 MiB, whatever the video weighs", async () => {
  const file = heavyFile(30, 50_000_000);
  const request = serveMkv(file, (sent) =>
    sent === 2 ? new Promise(() => {}) : undefined,
  );
  const { open } = player();
  open(0, [{ language: "fr" }]);
  await vi.advanceTimersByTimeAsync(5000);
  const { Range } = request.mock.calls[1][1].headers as Record<string, string>;
  const [from, to] = Range.slice(6).split("-").map(Number);
  expect(to + 1 - from).toBe(100_000_000);
});

test("after a jump, reading resumes at the new place without the lines in between", async () => {
  const request = serveMkv(mkvFile(every(10, 90)));
  const { reader, open, video } = player();
  open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(texts(reader.cues).at(-1)).toBe("L30");
  video.seeking = true;
  video.currentTime = 605;
  const before = request.mock.calls.length;
  await vi.advanceTimersByTimeAsync(5000);
  expect(request).toHaveBeenCalledTimes(before);
  expect(reader.ready).toBe(false);
  video.seeking = false;
  await vi.advanceTimersByTimeAsync(5000);
  expect(reader.ready).toBe(true);
  expect(texts(reader.cues)).toContain("L60");
  expect(texts(reader.cues)).not.toContain("L50");
  expect(reader.cues).toEqual(
    [...reader.cues].sort((a, b) => a.start - b.start),
  );
  // Going back to lines already read costs nothing.
  const sent = request.mock.calls.length;
  video.currentTime = 1;
  await vi.advanceTimersByTimeAsync(1000);
  expect(reader.ready).toBe(true);
  expect(request).toHaveBeenCalledTimes(sent);
  // The gap left by the jump is read when the picture comes to it, and only once.
  video.currentTime = 295;
  await vi.advanceTimersByTimeAsync(5000);
  expect(texts(reader.cues)).toEqual(texts(every(10, 90)));
  expect(request).toHaveBeenCalledTimes(sent + 1);
});

test("a jump away from the stretch being read leaves it for the right one", async () => {
  // 200 kB per line at 100 kB/s: the first stretch would last a minute.
  const request = serveMkv(
    mkvFile(every(10, 90, { video: 200_000 })),
    undefined,
    100,
  );
  const { reader, open, video, stopped } = player();
  open();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(request).toHaveBeenCalledTimes(3);
  expect(texts(reader.cues)).not.toContain("L12");
  // Within the stretch, but far ahead of what has arrived.
  video.currentTime = 200;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(request).toHaveBeenCalledTimes(4);
  expect(request.mock.calls[2][1].signal!.aborted).toBe(true);
  expect(texts(reader.cues)).toContain("L20");
  expect(texts(reader.cues)).not.toContain("L15");
  expect(reader.ready).toBe(true);
  // Beyond it.
  video.currentTime = 700;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(request).toHaveBeenCalledTimes(5);
  expect(texts(reader.cues)).toContain("L70");
  // A few seconds forward stay with the current one.
  video.currentTime += 15;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(request).toHaveBeenCalledTimes(5);
  expect(stopped).not.toHaveBeenCalled();
});

test("a line shows as soon as it is in, long before the next listed place", async () => {
  // One listed place every ten lines, received in 10 s.
  const lines = every(4, 90, { video: 100_000 });
  serveMkv(
    mkvFile(lines.map((l, i) => ({ ...l, listed: i % 10 === 0 }))),
    undefined,
    100,
  );
  const { reader, open, video, stopped } = player();
  open();
  await vi.advanceTimersByTimeAsync(14_000);
  expect(texts(reader.cues)).toContain("L3");
  expect(texts(reader.cues)).not.toContain("L9");
  // The place left on the way is read again: nothing appears or counts twice.
  video.currentTime = 325;
  await vi.advanceTimersByTimeAsync(15_000);
  expect(texts(reader.cues)).not.toContain("L9");
  video.currentTime = 1;
  await vi.advanceTimersByTimeAsync(110_000);
  expect(texts(reader.cues)).toEqual(texts(lines));
  expect(reader.detail).toContain("lignes 90/9");
  expect(stopped).not.toHaveBeenCalled();
});

test("a connection faster than the video is kept, however far the next listed place", async () => {
  // One listed place every 160 s of video, received in 80 s.
  const lines = every(4, 120, { video: 100_000 });
  serveMkv(
    mkvFile(lines.map((l, i) => ({ ...l, listed: i % 40 === 0 }))),
    undefined,
    50,
  );
  const { reader, open, stopped } = player();
  open();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(stopped).not.toHaveBeenCalled();
  expect(reader.ready).toBe(true);
  expect(texts(reader.cues)).not.toContain("L39");
  await vi.advanceTimersByTimeAsync(300_000);
  expect(texts(reader.cues)).toEqual(texts(lines));
  expect(stopped).not.toHaveBeenCalled();
});

test("repeated jumps never send more than eight requests a minute", async () => {
  const sent: number[] = [];
  serveMkv(mkvFile(every(10, 720)), () => void sent.push(Date.now()));
  const { open, video, stopped } = player();
  open();
  for (let i = 0; i < 30; i++) {
    video.currentTime = (i * 1700) % 7100;
    await vi.advanceTimersByTimeAsync(4000);
  }
  expect(sent.length).toBeGreaterThan(8);
  for (const [i, at] of sent.entries())
    if (i >= 8) expect(at - sent[i - 8]).toBeGreaterThanOrEqual(60_000);
  expect(stopped).not.toHaveBeenCalled();
});

test("after a jump, the text already on screen is found again", async () => {
  // A sign with a long duration, once stated by the index and once not.
  for (const [listed, lasts] of [
    ["with duration", 50],
    [true, 25],
  ] as const) {
    serveMkv(
      mkvFile([
        ...every(10, 40),
        { start: 400, text: "Panneau", lasts, listed },
        ...every(10, 90).slice(41),
      ]),
    );
    const { open, reader, video } = player();
    open();
    await vi.advanceTimersByTimeAsync(5000);
    video.currentTime = 400 + lasts - 5;
    await vi.advanceTimersByTimeAsync(3000);
    expect(reader.ready).toBe(true);
    expect(texts(reader.cues)).toContain("Panneau");
    reader.close();
  }
});

test("lines the index does not name are read too", async () => {
  serveMkv(
    mkvFile(every(10, 30).map((l, i) => ({ ...l, listed: i % 5 === 0 }))),
  );
  const { open, reader } = player();
  open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(texts(reader.cues)).toEqual(texts(every(10, 30)));
  expect(reader.detail).toContain("lignes 30/6");
});

test.each([
  ["", []],
  [
    ", after fonts and tags",
    [
      el(0x1941a469, new Uint8Array(600_000)),
      el(0x1254c367, new Uint8Array(50)),
    ],
  ],
])(
  "lines before the first place the index names are read too%s",
  async (_name, extra) => {
    const lines = every(10, 6).map((l, i) => ({ ...l, listed: i > 1 }));
    serveMkv(mkvFile(lines, undefined, ...extra));
    const { open, reader, stopped } = player();
    open();
    await vi.advanceTimersByTimeAsync(8000);
    expect(texts(reader.cues)).toEqual(texts(lines));
    expect(reader.ready).toBe(true);
    expect(stopped).not.toHaveBeenCalled();
  },
);

test("fonts and tags before the video do not stop a fully listed file", async () => {
  const request = serveMkv(
    mkvFile(
      every(10, 6),
      undefined,
      el(0x1941a469, new Uint8Array(600_000)),
      el(0x1254c367, new Uint8Array(50)),
    ),
  );
  const { open, reader, stopped } = player();
  open();
  await vi.advanceTimersByTimeAsync(8000);
  expect(texts(reader.cues)).toEqual(texts(every(10, 6)));
  expect(stopped).not.toHaveBeenCalled();
  // The fonts themselves are not downloaded.
  const { Range } = request.mock.calls[2][1].headers as Record<string, string>;
  expect(Number(/\d+/.exec(Range)![0])).toBeGreaterThan(600_000);
});

test("a stretch that cannot stay below 128 MiB is left to the TV", async () => {
  // Two places 200 MB apart: known before anything is asked.
  const apart = serveMkv(heavyFile(2, 200_000_000));
  const first = player();
  first.open(0, [{ language: "fr" }]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(apart).toHaveBeenCalledOnce();
  expect(first.reader.detail).toContain("arrêt index inutilisable");

  // The last place of a file of unknown length: the limit is found on the way.
  const zeros = new Uint8Array(8 * 1024 * 1024);
  let given = 0;
  const endless = serveMkv(heavyFile(1, 0, false), (request) => {
    if (request !== 2) return undefined;
    const start = Buffer.concat([
      el(0x1f43b675, el(0xe7, 0)),
      Buffer.from("ec0100000fffffffff", "hex"),
    ]);
    return new Response(
      new ReadableStream({
        pull(stream) {
          stream.enqueue(given ? zeros : new Uint8Array(start));
          given += zeros.length;
        },
      }),
      { status: 206 },
    );
  });
  const second = player();
  second.open(0, [{ language: "fr" }]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(endless).toHaveBeenCalledTimes(2);
  expect(second.stopped).toHaveBeenCalledExactlyOnceWith(true);
  expect(second.reader.detail).toContain("arrêt index inutilisable");
  expect(given).toBeLessThan(160 * 1024 * 1024);
});

test("asking again after a cut index or lines without duration starts from what is sound", async () => {
  const request = serveMkv(mkvFile(every(10, 60, { video: 70_000 })), (sent) =>
    sent === 2
      ? new Response(
          new Uint8Array(el(0x1c53bb6b, "cut short").subarray(0, 9)),
          {
            status: 206,
          },
        )
      : undefined,
  );
  const { open, reader, stopped } = player();
  open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(stopped).toHaveBeenCalledOnce();
  expect(reader.detail).toContain("arrêt index inutilisable");
  open();
  await vi.advanceTimersByTimeAsync(8000);
  expect(request).toHaveBeenCalledTimes(4);
  expect(reader.ready).toBe(true);

  serveMkv(mkvFile([{ start: 1, text: "L", lasts: null }]));
  const other = player();
  for (const times of [1, 2]) {
    other.open();
    await vi.advanceTimersByTimeAsync(5000);
    expect(other.stopped).toHaveBeenCalledTimes(times);
    expect(other.reader.ready).toBe(false);
  }
});

const ZLIB = el(0x6d80, el(0x6240, el(0x5034)));
/** Replaces the browser's zlib, which does not follow the fake timers. */
const stubInflate = (transform: Transformer<Uint8Array>["transform"]) =>
  vi.stubGlobal(
    "DecompressionStream",
    class extends TransformStream<Uint8Array> {
      constructor() {
        super({ transform });
      }
    },
  );

test("a track chosen while text is being decoded gets no line from the previous one", async () => {
  // Only compressed text takes time to decode.
  serveMkv(
    mkvFile(every(10, 6), [
      track(1, "S_TEXT/ASS", "eng"),
      track(2, "S_TEXT/ASS", "fre", ZLIB),
    ]),
  );
  const { open, reader } = player();
  const decoded: (() => void)[] = [];
  stubInflate(async (bytes, out) => {
    if (!decoded.length) await new Promise<void>((done) => decoded.push(done));
    out.enqueue(bytes);
  });
  open(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(decoded).toHaveLength(1);
  open(0);
  await vi.advanceTimersByTimeAsync(5000);
  decoded[0]();
  await vi.advanceTimersByTimeAsync(1000);
  expect(reader.cues).toEqual([]);
  // Nothing was marked as read by the abandoned attempt.
  open(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(reader.cues).toHaveLength(6);
});

test("the offset moves the window that is read", async () => {
  serveMkv(mkvFile(every(10, 60)));
  const { reader, open } = player(-100);
  open();
  await vi.advanceTimersByTimeAsync(5000);
  // Reading starts at 100 s, less the time a line of unknown duration may last.
  expect(texts(reader.cues)[0]).toBe("L8");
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
  ["a refusal", 1, refused(403), "refus 403 sans redirection"],
  ["a missing file", 2, refused(404), "refus 404 sans redirection"],
  ["a refused range", 2, refused(416), "refus 416 sans redirection"],
  ["a rate limit", 3, refused(429), "refus 429 sans redirection"],
  [
    "a long wait",
    3,
    refused(429, { "Retry-After": "3600" }),
    "refus 429 sans redirection",
  ],
  ["another refusal", 3, refused(509), "refus autre 5xx sans redirection"],
  [
    "a refusal by the address behind the redirect",
    3,
    () => Object.defineProperty(refused(403)(), "redirected", { value: true }),
    "refus 403 après redirection",
  ],
  ["a whole file", 1, () => new Response("all"), "réponse non partielle"],
  [
    "another content",
    1,
    () => new Response("\0\0\0\x18ftypmp42", { status: 206 }),
    "contenu inattendu",
  ],
  [
    "bytes that are not the announced ones",
    3,
    () => new Response(new Uint8Array(9000), { status: 206 }),
    "contenu inattendu",
  ],
  [
    "an answer that ends early",
    3,
    () => new Response(null, { status: 206 }),
    "réponse coupée",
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

test.each(["error", "end"] as const)(
  "an answer cut on the way (%s) is continued, without reading its lines again",
  async (by) => {
    // The first stretch would take 60 s: it is cut about halfway.
    const request = serveMkv(
      mkvFile(every(10, 60, { video: 200_000 })),
      undefined,
      100,
    );
    const { reader, open, stopped, video } = player();
    open();
    await vi.advanceTimersByTimeAsync(40_000);
    const known = texts(reader.cues);
    expect(known.length).toBeGreaterThan(10);
    request.cut(by);
    // Enough is known ahead of the picture: nothing is asked at once.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(request).toHaveBeenCalledTimes(3);
    expect(texts(reader.cues)).toEqual(known);
    expect(reader.ready).toBe(true);
    while (video.currentTime < 590) await vi.advanceTimersByTimeAsync(10_000);
    const ranges = request.mock.calls.map(([, init]) =>
      (init.headers as Record<string, string>).Range.match(/\d+/g)!.map(Number),
    );
    expect(ranges[3][0]).toBeGreaterThan(ranges[2][0]);
    expect(ranges[3][0]).toBeLessThan(ranges[2][1]);
    expect(texts(reader.cues)).toEqual(texts(every(10, 60)));
    expect(reader.detail).toContain("lignes 60/60");
    expect(stopped).not.toHaveBeenCalled();
  },
);

test("a refusal after a cut answer still ends the reading", async () => {
  const request = serveMkv(
    mkvFile(every(10, 60, { video: 200_000 })),
    (sent) => (sent === 4 ? refused(403)() : undefined),
    100,
  );
  const { reader, open, stopped } = player();
  open();
  await vi.advanceTimersByTimeAsync(15_000);
  request.cut();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(request).toHaveBeenCalledTimes(4);
  expect(stopped).toHaveBeenCalledExactlyOnceWith(true);
  expect(reader.detail).toContain("arrêt refus 403");
});

test.each([
  ["within a minute end the reading", 8000, true],
  ["further apart do not", 31_000, false],
])("three cut answers %s", async (_name, apart, ends) => {
  // Little faster than the picture, so an answer is on its way at each cut.
  const request = serveMkv(
    mkvFile(every(10, 60, { video: 300_000 })),
    undefined,
    60,
  );
  const { reader, open, stopped } = player();
  open();
  await vi.advanceTimersByTimeAsync(10_000);
  for (let i = 0; i < 3; i++) {
    expect(stopped).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(apart);
    expect(request).toHaveBeenCalledTimes(3 + i);
    request.cut();
  }
  await vi.advanceTimersByTimeAsync(30_000);
  expect(request).toHaveBeenCalledTimes(ends ? 5 : 6);
  expect(stopped).toHaveBeenCalledTimes(ends ? 1 : 0);
  expect(reader.detail.includes("arrêt réponse coupée")).toBe(ends);
});

test("a server asking for a short wait is obeyed once, then never again", async () => {
  const sent: number[] = [];
  serveMkv(mkvFile(every(10, 90, { video: 70_000 })), (request) => {
    sent.push(Date.now());
    return request === 3 || request === 5
      ? refused(429, { "Retry-After": "20" })()
      : undefined;
  });
  const { open, reader, stopped, video } = player();
  open();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(sent).toHaveLength(3);
  expect(reader.ready).toBe(false);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent).toHaveLength(4);
  expect(sent[3] - sent[2]).toBeGreaterThanOrEqual(20_000);
  expect(reader.ready).toBe(true);
  expect(reader.detail).toContain("attente 429");
  video.currentTime = 700;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sent).toHaveLength(5);
  expect(stopped).toHaveBeenCalledExactlyOnceWith(true);
  expect(reader.detail).toContain("arrêt refus 429");
});

test.each([
  ["playback passes the stretch it was for", 60, () => {}],
  [
    "the viewer jumps",
    30,
    (video: { currentTime: number }) => void (video.currentTime = 500),
  ],
  [
    "the track is chosen again",
    30,
    (_video: { currentTime: number }, again: () => void) => again(),
  ],
])("a wait asked by the server holds when %s", async (_name, wait, then) => {
  const sent: number[] = [];
  serveMkv(mkvFile(every(10, 90, { video: 70_000 })), (request) => {
    sent.push(Date.now());
    return request === 3
      ? refused(429, { "Retry-After": String(wait) })()
      : undefined;
  });
  const { open, reader, stopped, video } = player();
  open();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent).toHaveLength(3);
  then(video, open);
  await vi.advanceTimersByTimeAsync((wait - 8) * 1000);
  expect(sent).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent.length).toBeGreaterThan(3);
  expect(sent[3] - sent[2]).toBeGreaterThanOrEqual(wait * 1000);
  expect(reader.ready).toBe(true);
  expect(stopped).not.toHaveBeenCalled();
});

test("a file that does not state its length is read to its last line", async () => {
  const clusters = every(10, 20).map(({ start, text }) =>
    el(
      0x1f43b675,
      el(0xe7, start * 1000),
      picture(100),
      block(2, line(text), 2000),
    ),
  );
  const tracks = el(0x1654ae6b, track(2, "S_TEXT/ASS", "fre"));
  const index = (from: number) => {
    let at = from;
    return el(
      0x1c53bb6b,
      ...clusters.map((cluster, i) => {
        const position = Buffer.alloc(4);
        position.writeUInt32BE(at);
        at += cluster.length;
        return el(
          0xbb,
          el(0xb3, i * 10_000),
          el(0xb7, el(0xf7, 2), el(0xf1, position)),
        );
      }),
    );
  };
  const file = Buffer.concat([
    el(0x1a45dfa3),
    Buffer.from("1853806701ffffffffffffff", "hex"),
    tracks,
    index(tracks.length + index(0).length),
    ...clusters,
  ]);
  serveMkv(file);
  const { open, reader, stopped, video } = player();
  open(0, [{ language: "fr" }]);
  await vi.advanceTimersByTimeAsync(20_000);
  video.currentTime = 175;
  await vi.advanceTimersByTimeAsync(20_000);
  expect(stopped).not.toHaveBeenCalled();
  expect(texts(reader.cues)).toEqual(texts(every(10, 20)));
});

test("a request that brings nothing for 10 s is dropped", async () => {
  serveMkv(mkvFile(every(10, 60)), () => new Promise<Response>(() => {}));
  const { open, stopped, reader } = player();
  open();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(stopped).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2000);
  expect(stopped).toHaveBeenCalledExactlyOnceWith(true);
  expect(reader.detail).toContain("arrêt sans données");
});

test("a connection slower than the video ends the reading", async () => {
  // 500 kB for each line every 10 s, received at 20 kB/s.
  serveMkv(mkvFile(every(10, 60, { video: 500_000 })), undefined, 20);
  const { open, stopped, reader } = player();
  open();
  // The first 512 KiB and the index take half a minute at this pace.
  await vi.advanceTimersByTimeAsync(40_000);
  expect(reader.ready).toBe(false);
  expect(reader.detail).toContain("(attente)");
  expect(stopped).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(stopped).toHaveBeenCalledExactlyOnceWith(true);
  expect(reader.detail).toContain("arrêt débit insuffisant");
  expect(reader.detail).not.toContain("attente");
});

test("a video that freezes stops the reading, a short wait only holds it", async () => {
  // Slow enough for the first stretch to last through the whole test.
  const request = serveMkv(
    mkvFile(every(10, 40, { video: 400_000 })),
    undefined,
    150,
  );
  const { open, freeze, stopped, reader } = player();
  open();
  await vi.advanceTimersByTimeAsync(20_000);
  freeze();
  await vi.advanceTimersByTimeAsync(2000);
  const held = reader.cues.length;
  await vi.advanceTimersByTimeAsync(2500);
  expect(reader.cues).toHaveLength(held);
  freeze(false);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(reader.cues.length).toBeGreaterThan(held);
  expect(request).toHaveBeenCalledTimes(3);
  expect(stopped).not.toHaveBeenCalled();
  freeze();
  await vi.advanceTimersByTimeAsync(6000);
  expect(stopped).toHaveBeenCalledExactlyOnceWith(true);
  expect(reader.detail).toContain("arrêt vidéo figée");
});

test("a pause lets the current stretch finish and starts no other", async () => {
  const request = serveMkv(
    mkvFile(every(10, 90, { video: 60_000 })),
    undefined,
    100,
  );
  const { open, video, reader, stopped } = player();
  open();
  await vi.advanceTimersByTimeAsync(12_000);
  expect(texts(reader.cues)).not.toContain("L25");
  video.paused = true;
  video.currentTime = 100;
  await vi.advanceTimersByTimeAsync(120_000);
  expect(texts(reader.cues)).toContain("L29");
  expect(request).toHaveBeenCalledTimes(3);
  expect(stopped).not.toHaveBeenCalled();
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
  ["another format", 0, TV, "PGS laissé à la TV"],
  [
    "a track the file does not name",
    0,
    [{ language: "" }],
    "piste 1 non identifiée",
  ],
  [
    "an ambiguous language",
    0,
    [{ language: "fr" }, { language: "fr" }],
    "piste 1 non identifiée",
  ],
])(
  "%s stays with the TV after one request",
  async (_, position, tv, reason) => {
    const request = serveMkv(mkvFile(every(10, 60)));
    const { reader, open, stopped } = player();
    open(position, tv);
    expect(reader.reads(tv, position)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reader.reads(tv, position)).toBe(false);
    expect(request).toHaveBeenCalledOnce();
    expect(stopped).toHaveBeenCalledExactlyOnceWith(false);
    expect(reader.running).toBe(false);
    expect(reader.detail).toContain(reason);
  },
);

const FORCED = el(0x55aa, 1);
const zlib = el(0x6d80, el(0x6240, el(0x5034, el(0x4254, 0))));
const srt = (number: number, language: string, ...more: Uint8Array[]) =>
  track(number, "S_TEXT/UTF8", language, ...more);
const pgs = (number: number, language: string) =>
  track(number, "S_HDMV/PGS", language, zlib);
/** What the C5 says of its tracks: a language and "text", or "image" on some of them. */
const tvList = (list: string) =>
  list.split(" ").map((entry) => {
    const [language, format = "text"] = entry.split("/");
    return { language, format };
  });

// The wanted track is always number 2 in the file: reading another one finds no line.
test.each([
  [
    "an image that the TV leaves out",
    [srt(1, "fre", FORCED), srt(2, "fre"), pgs(3, "fre")],
    "fr fr",
    1,
  ],
  [
    "images left out in several languages",
    [
      srt(4, "eng"),
      pgs(5, "eng"),
      srt(1, "fre", FORCED),
      srt(2, "fre"),
      pgs(3, "fre"),
    ],
    "en fr fr",
    2,
  ],
  [
    "images listed as such, in another order",
    [pgs(3, "fre"), srt(1, "fre", FORCED), srt(2, "fre")],
    "fr fr fr/image",
    1,
  ],
  [
    "images also listed as text",
    [srt(1, "fre", FORCED), srt(2, "fre"), pgs(3, "fre")],
    "fr fr fr",
    1,
  ],
  [
    "languages written another way",
    [srt(4, "dut"), srt(5, "jpn"), srt(1, "fre", FORCED), srt(2, "fre")],
    "nl ja fr fr",
    3,
  ],
  [
    "a language that the TV does not know",
    [srt(4, "eng"), srt(1, "fre", FORCED), srt(2, "fre")],
    "/text fr fr",
    2,
  ],
  [
    "a track that only the TV lists",
    [srt(1, "fre", FORCED), srt(2, "fre"), pgs(3, "fre")],
    "en fr fr",
    2,
  ],
])("%s does not hide the wanted track", async (_, file, list, position) => {
  const tv = tvList(list);
  serveMkv(mkvFile(every(10, 6, { plain: true }), file));
  const { reader, open, stopped } = player();
  open(position, tv);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reader.reads(tv, position)).toBe(true);
  expect(texts(reader.cues)).toEqual(texts(every(10, 6)));
  expect(stopped).not.toHaveBeenCalled();
});

test.each([
  ["fewer tracks in this language on the TV", "en fr", 1],
  ["more tracks in this language on the TV", "fr fr fr fr", 1],
  ["no language on the TV, among fewer tracks", "/text", 0],
])("%s: the TV keeps the track", async (_, list, position) => {
  const tv = tvList(list);
  const request = serveMkv(
    mkvFile(every(10, 6, { plain: true }), [
      srt(1, "fre", FORCED),
      srt(2, "fre"),
      pgs(3, "fre"),
      srt(4, "zz-private"),
    ]),
  );
  const { reader, open, stopped } = player();
  open(position, tv);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reader.reads(tv, position)).toBe(false);
  expect(request).toHaveBeenCalledOnce();
  expect(stopped).toHaveBeenCalledExactlyOnceWith(false);
  // The two lists are what explains a mismatch.
  expect(reader.detail).toContain(
    `piste ${position + 1} non identifiée · fichier [fr/SRT forcé, fr/SRT, fr/PGS, zz/SRT]`,
  );
});

test("a format the TV names or leaves unexplained never leads to another track", async () => {
  const ass = (number: number) => track(number, "S_TEXT/ASS", "fre");
  const matched = async (
    file: ReturnType<typeof track>[],
    list: string,
    position: number,
  ) => {
    const tv = tvList(list);
    serveMkv(mkvFile(every(10, 6, { plain: true }), file));
    const { reader, open } = player();
    open(position, tv);
    await vi.advanceTimersByTimeAsync(2000);
    return {
      reads: reader.reads(tv, position),
      ass: reader.isAss(tv, position),
    };
  };
  const tv = { reads: false, ass: false };
  // The unexplained entry is the ASS track: the third one is the image.
  const mixed = [srt(1, "fre"), ass(2), pgs(3, "fre")];
  expect(await matched(mixed, "fr fr/? fr", 2)).toEqual(tv);
  expect(await matched(mixed, "fr fr/? fr", 1)).toEqual({
    reads: true,
    ass: true,
  });
  expect(await matched([...mixed, pgs(4, "fre")], "fr fr/? fr", 2)).toEqual(tv);
  // Same count, but the TV names the formats in the other order.
  const swapped = [ass(1), srt(2, "fre"), pgs(3, "fre")];
  expect(await matched(swapped, "fr/srt fr/ass", 0)).toEqual(tv);
  expect(await matched(swapped, "fr/ass fr/srt", 1)).toEqual({
    reads: true,
    ass: false,
  });
  const ssa = [track(1, "S_TEXT/SSA", "fre"), ass(2)];
  expect(await matched(ssa, "fr/ass fr/ssa", 0)).toEqual(tv);
  // The only track in its language is known whatever the TV calls it, and ASS must be.
  expect(await matched([srt(1, "und"), ass(2)], "fr/srt", 0)).toEqual({
    reads: true,
    ass: true,
  });
});

test("a missing language that leaves two answers means no match", async () => {
  const reads = async (
    file: ReturnType<typeof track>[],
    list: string,
    position: number,
  ) => {
    const tv = tvList(list);
    serveMkv(mkvFile(every(10, 6, { plain: true }), file));
    const { reader, open } = player();
    open(position, tv);
    await vi.advanceTimersByTimeAsync(2000);
    return reader.reads(tv, position);
  };
  // Either the TV lists the image as text, or its first track is not in the file.
  const forced = [srt(1, "fre", FORCED), srt(2, "fre"), pgs(3, "fre")];
  expect(await reads(forced, "/text fr fr", 1)).toBe(false);
  expect(await reads(forced, "/text fr fr", 2)).toBe(false);
  // The track without a language may be one of the two French ones.
  const unnamed = [
    srt(1, "und"),
    srt(2, "fre"),
    track(3, "S_TEXT/ASS", "fre"),
    srt(4, "eng"),
    pgs(5, "eng"),
  ];
  expect(await reads(unnamed, "fr fr /text", 1)).toBe(false);
});

test("an ASS track is still recognized beside SRT and images", async () => {
  const tv = tvList("fr fr");
  serveMkv(
    mkvFile(every(10, 6), [
      srt(1, "fre", FORCED),
      track(2, "S_TEXT/ASS", "fre"),
      pgs(3, "fre"),
    ]),
  );
  const { reader, open } = player();
  open(1, tv);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reader.isAss(tv, 1)).toBe(true);
  expect(reader.isAss(tv, 0)).toBe(false);
});

test.each([
  ["S_TEXT/UTF8", "SRT"],
  ["S_TEXT/WEBVTT", "WebVTT"],
])(
  "%s text is read without its tags, line breaks kept",
  async (codec, name) => {
    serveMkv(
      mkvFile(
        [
          { start: 1, text: "{\\an8}<i>Salut</i>,\r\nça va ?", plain: true },
          { start: 5, text: "1,0,2,3,4,5,6,7,8,9 {x} &amp; fin", plain: true },
        ],
        [track(1, "S_TEXT/ASS", "eng"), track(2, codec, "fre")],
      ),
    );
    const { reader, open, stopped } = player();
    open();
    await vi.advanceTimersByTimeAsync(5000);
    expect(reader.cues).toEqual([
      { start: 1, end: 3, text: "Salut,\nça va ?" },
      { start: 5, end: 7, text: "1,0,2,3,4,5,6,7,8,9 {x} & fin" },
    ]);
    expect(reader.detail).toContain(`${name} lu par Sofaly`);
    expect(stopped).not.toHaveBeenCalled();
    // Only a track the file calls ASS must stay away from the TV.
    expect([0, 1].map((position) => reader.reads(TV, position))).toEqual([
      true,
      true,
    ]);
    expect([0, 1].map((position) => reader.isAss(TV, position))).toEqual([
      true,
      false,
    ]);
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

test("no line of the previous track is left under one that cannot be read", async () => {
  const encrypted = el(0x6d80, el(0x6240, el(0x5033, 1)));
  serveMkv(
    mkvFile(every(10, 6), [
      track(1, "S_TEXT/ASS", "eng", encrypted),
      track(2, "S_TEXT/ASS", "fre"),
    ]),
  );
  const { reader, open } = player();
  open(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(reader.cues).toHaveLength(6);
  open(0);
  expect(reader.reads(TV, 0)).toBe(true);
  expect(reader.cues).toEqual([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(reader.detail).toContain("arrêt stockage non pris en charge");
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
      { start: 9, text: `{\\p1}${"m 0 0 ".repeat(20_000)}` },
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
  reader.close();

  // The same drawing fits in a block once compressed, and still counts for its real size.
  stubInflate((bytes, out) => {
    out.enqueue(bytes);
    if (bytes.includes(0x5c)) out.enqueue(new Uint8Array(64 * 1024));
  });
  serveMkv(
    mkvFile(
      [
        { start: 1, text: "Panneau" },
        { start: 9, text: "{\\p1}m 0 0" },
        { start: 12, text: "Suite" },
      ],
      [track(2, "S_TEXT/ASS", "fre", ZLIB)],
    ),
  );
  const packed = player();
  packed.open(0, [{ language: "fr" }]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(texts(packed.reader.cues)).toEqual(["Panneau", "Suite"]);
  expect(packed.reader.detail).toContain("lignes 3/3");
  expect(packed.reader.detail).toContain("trop longues 1");
  expect(packed.stopped).not.toHaveBeenCalled();
});

test("a line without duration is passed over, a track written that way is left to the TV", async () => {
  const lines = every(10, 6);
  serveMkv(mkvFile(lines.map((l, i) => (i === 2 ? { ...l, lasts: null } : l))));
  const { reader, open } = player();
  open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(texts(reader.cues)).toEqual(["L0", "L1", "L3", "L4", "L5"]);
  expect(reader.detail).toContain("sans durée 1");
  reader.close();

  serveMkv(mkvFile(every(10, 6, { lasts: null })));
  const other = player();
  other.open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(other.stopped).toHaveBeenCalledExactlyOnceWith(true);
  expect(other.reader.detail).toContain("arrêt ligne sans durée");
});
