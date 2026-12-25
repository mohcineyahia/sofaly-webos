import { afterEach, expect, test, vi } from "vitest";
import {
  maybeReadable,
  nativeText,
  nativeTracksOf,
  type LunaCall,
} from "./native-text";

afterEach(() => vi.useRealTimers());

function fakeLuna(
  reply: (method: string, body: Record<string, unknown>) => unknown,
) {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const listeners = new Map<
    string,
    (message: Record<string, unknown>) => void
  >();
  const cancelled: string[] = [];
  const call: LunaCall = (method, body, onMessage) => {
    calls.push({ method, body });
    listeners.set(method, onMessage);
    const answer = reply(method, body);
    if (answer)
      queueMicrotask(() => onMessage(answer as Record<string, unknown>));
    return () => cancelled.push(method);
  };
  return { call, calls, listeners, cancelled };
}

test("source info yields indexed tracks and blanks unknown languages", () => {
  expect(
    nativeTracksOf({
      sourceInfo: {
        programInfo: [
          {
            subtitleTrackInfo: [
              { language: "fre" },
              { language: "(null)" },
              null,
            ],
          },
        ],
      },
    }),
  ).toEqual([
    {
      index: 0,
      language: "fre",
      format: "",
      fields: ["language"],
      otherFields: 0,
    },
    {
      index: 1,
      language: "",
      format: "",
      fields: ["language"],
      otherFields: 0,
    },
    { index: 2, language: "", format: "", fields: [], otherFields: 0 },
  ]);
  expect(
    nativeTracksOf({
      sourceInfo: {
        programInfo: [
          {
            subtitleTrackInfo: [
              { language: "fre", codec: "S_TEXT/ASS", private_title: "x" },
              { language: "eng", type: "Private Title" },
              {
                language: "spa",
                codec: "not available",
                type: "text",
                format: "PGS",
              },
              { language: "ita", codec: "nas01" },
              { codecType: "text", format: "S_TEXT/ASS" },
              { codecType: 3, type: "text" },
              { codecType: 3 },
            ],
          },
        ],
      },
    })?.map(({ format, fields, otherFields }) => [format, fields, otherFields]),
  ).toEqual([
    ["s_text/ass", ["language", "codec"], 1],
    ["?", ["language", "type"], 0],
    ["pgs", ["language", "codec", "type", "format"], 0],
    ["?", ["language", "codec"], 0],
    ["s_text/ass", ["codecType", "format"], 0],
    ["text", ["codecType", "type"], 0],
    ["3", ["codecType"], 0],
  ]);
  expect(nativeTracksOf({ returnValue: true })).toBeUndefined();
  expect(nativeTracksOf({ sourceInfo: { programInfo: [{}] } })).toBeUndefined();
  expect(
    nativeTracksOf({
      sourceInfo: { programInfo: [{ subtitleTrackInfo: [] }] },
    }),
  ).toEqual([]);
});

test("the file is examined for text the TV names or leaves unnamed, never for images", () => {
  const readable = (codec: string) =>
    maybeReadable(
      nativeTracksOf({
        sourceInfo: { programInfo: [{ subtitleTrackInfo: [{ codec }] }] },
      })![0],
    );
  for (const codec of [
    "",
    "text",
    "ass",
    "S_TEXT/SSA",
    "srt",
    "SubRip",
    "S_TEXT/UTF8",
    "vtt",
    "WebVTT",
    "S_TEXT/WEBVTT",
  ])
    expect(readable(codec), codec).toBe(true);
  for (const codec of ["pgs", "S_HDMV/PGS", "bitmap", "mov_text", "ttml"])
    expect(readable(codec), codec).toBe(false);
});

test("only the latest call reports, the panel is told, and a list-less stream can be retried", async () => {
  vi.useFakeTimers();
  const video = { mediaId: "_m5", currentTime: 0 } as HTMLVideoElement & {
    mediaId?: string;
  };
  const replies: { method: string; answer: (ok: boolean) => void }[] = [];
  let listen: (message: Record<string, unknown>) => void = () => {};
  const call: LunaCall = (method, _body, onMessage) => {
    if (method === "subscribe") listen = onMessage;
    else if (method !== "unsubscribe")
      replies.push({
        method,
        answer: (ok) =>
          onMessage(
            ok ? { returnValue: true } : { returnValue: false, errorCode: -3 },
          ),
      });
    return () => {};
  };
  const onDetail = vi.fn();
  const text = nativeText(video, () => {}, call, onDetail);
  await vi.advanceTimersByTimeAsync(300);
  onDetail.mockClear();
  for (let i = 0; i < 29; i++) listen({ sourceInfo: { programInfo: [{}] } });
  expect(text.status).toBe("attente pistes");
  expect(onDetail).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(onDetail).toHaveBeenCalledOnce();
  expect(text.detail).toContain("messages 29");
  listen({ bufferRange: {} });
  expect(text.status).toBe("sans liste");
  expect(text.canRetry).toBe(true);
  text.retry();
  listen({ returnValue: true });
  expect(text.status).toBe("attente pistes");
  listen({
    sourceInfo: { programInfo: [{ subtitleTrackInfo: [{ language: "fr" }] }] },
  });
  expect(text.status).toBe("pistes 1");

  text.select(text.tracks[0], () => {});
  replies[0].answer(true);
  await vi.advanceTimersByTimeAsync(500);
  replies[1].answer(true);
  onDetail.mockClear();
  text.reapply();
  expect(onDetail).toHaveBeenCalled();
  text.reapply();
  replies[3].answer(false);
  replies[2].answer(true);
  expect(text.detail).toContain("dernier setSubtitleEnable refus -3 0:00");
  text.dispose();
});

test("native text waits for a media id, lists tracks and selects through the pipeline", async () => {
  vi.useFakeTimers();
  const video = {} as HTMLVideoElement & { mediaId?: string };
  const luna = fakeLuna((method) =>
    method === "subscribe" ? undefined : { returnValue: true },
  );
  const onTracks = vi.fn();
  const text = nativeText(video, onTracks, luna.call);
  expect(text.status).toBe("attente mediaId");
  await vi.advanceTimersByTimeAsync(600);
  expect(luna.calls).toEqual([]);
  video.mediaId = "_m1";
  await vi.advanceTimersByTimeAsync(300);
  expect(luna.calls).toEqual([
    { method: "subscribe", body: { mediaId: "_m1", subscribe: true } },
  ]);
  luna.listeners.get("subscribe")!({
    sourceInfo: {
      programInfo: [
        { subtitleTrackInfo: [{ language: "eng" }, { language: "fre" }] },
      ],
    },
  });
  expect(text.status).toBe("pistes 2");
  expect(text.tracks.map((track) => track.language)).toEqual(["eng", "fre"]);
  const announced = text.tracks;
  luna.listeners.get("subscribe")!({
    sourceInfo: {
      programInfo: [
        { subtitleTrackInfo: [{ language: "eng" }, { language: "fre" }] },
      ],
    },
  });
  expect(text.tracks[1]).toBe(announced[1]);
  expect(luna.cancelled).toEqual(["subscribe"]);
  expect(luna.calls[1]).toEqual({
    method: "unsubscribe",
    body: { mediaId: "_m1" },
  });
  expect(text.detail).toBe(
    "texte TV jamais activé · abonnement fermé · messages 1 · dernier aucun · réapplications 0",
  );

  const done = vi.fn();
  text.select(text.tracks[1], done);
  await vi.advanceTimersByTimeAsync(0);
  expect(luna.calls).toHaveLength(3);
  expect(done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(luna.calls.slice(2)).toEqual([
    { method: "setSubtitleEnable", body: { mediaId: "_m1", enable: true } },
    { method: "selectTrack", body: { mediaId: "_m1", type: "text", index: 1 } },
  ]);
  expect(done).toHaveBeenCalledWith(true);
  expect(text.detail).toContain("texte TV activé ·");

  text.select(null, done);
  await vi.advanceTimersByTimeAsync(0);
  expect(luna.calls.at(-1)).toEqual({
    method: "setSubtitleEnable",
    body: { mediaId: "_m1", enable: false },
  });
  expect(text.detail).toContain("texte TV coupé ·");
  expect(text.detail).toContain("dernier setSubtitleEnable ok 0:00");
  text.dispose();
});

test("a seek turns TV text back on without choosing the track again, and discovery can be retried", async () => {
  vi.useFakeTimers();
  const video = { mediaId: "_m4", currentTime: 75 } as HTMLVideoElement & {
    mediaId?: string;
  };
  const luna = fakeLuna((method) =>
    method === "subscribe" ? undefined : { returnValue: true },
  );
  const onTracks = vi.fn();
  const text = nativeText(video, onTracks, luna.call);
  await vi.advanceTimersByTimeAsync(300);
  luna.listeners.get("subscribe")!({ returnValue: false, errorCode: -7 });
  expect(text.status).toBe("erreur subscribe -7");
  for (let attempt = 0; attempt < 3; attempt++) {
    expect(text.canRetry).toBe(true);
    text.retry();
    expect(luna.calls.at(-1)?.method).toBe("subscribe");
    luna.listeners.get("subscribe")!({ returnValue: false, errorCode: -7 });
  }
  expect(text.canRetry).toBe(false);
  text.retry();
  expect(
    luna.calls.filter(({ method }) => method === "subscribe"),
  ).toHaveLength(4);

  text.select({ index: 1, language: "en" }, () => {});
  await vi.advanceTimersByTimeAsync(500);
  const before = luna.calls.length;
  text.reapply();
  await vi.advanceTimersByTimeAsync(0);
  expect(luna.calls.slice(before)).toEqual([
    { method: "setSubtitleEnable", body: { mediaId: "_m4", enable: true } },
  ]);
  expect(text.detail).toContain(
    "dernier setSubtitleEnable ok 1:15 · réapplications 1",
  );
  text.dispose();
});

test("a track the TV already held is shown again through another one", async () => {
  vi.useFakeTimers();
  const video = { mediaId: "_m6", currentTime: 0 } as HTMLVideoElement & {
    mediaId?: string;
  };
  let refused = -1;
  const luna = fakeLuna((method, { index }) =>
    method === "subscribe" ? undefined : { returnValue: index !== refused },
  );
  const text = nativeText(video, () => {}, luna.call);
  await vi.advanceTimersByTimeAsync(300);
  const list = (...languages: string[]) =>
    luna.listeners.get("subscribe")!({
      sourceInfo: {
        programInfo: [
          { subtitleTrackInfo: languages.map((language) => ({ language })) },
        ],
      },
    });
  list("en", "fr");
  const [en, fr] = text.tracks;
  const done = vi.fn();
  /** What the TV receives for one choice. */
  const sent = async (track: typeof fr | null) => {
    const before = luna.calls.length;
    text.select(track, done);
    await vi.advanceTimersByTimeAsync(2000);
    return luna.calls
      .slice(before)
      .map(({ body }) => body.index ?? body.enable);
  };

  expect(await sent(fr)).toEqual([true, 1]);
  expect(text.detail).not.toContain("retour TV");
  expect(await sent(null)).toEqual([false]);
  expect(await sent(fr)).toEqual([true, 0, 1]);
  expect(text.detail).toContain(
    "retour TV [activation ok, autre piste ok, piste ok]",
  );
  // The track is on screen: choosing it again changes nothing, and another one is direct.
  expect(await sent(fr)).toEqual([true, 1]);
  await sent(null);
  expect(await sent(en)).toEqual([true, 0]);

  // A refused detour does not prevent the wanted track.
  await sent(null);
  refused = 1;
  expect(await sent(en)).toEqual([true, 1, 0]);
  expect(text.detail).toContain(
    "retour TV [activation ok, autre piste refus, piste ok]",
  );
  expect(done.mock.calls.every(([ok]) => ok === true)).toBe(true);

  // A stale Off may still have reached the TV.
  text.select(null, done);
  expect(await sent(en)).toEqual([true, 1, 0]);
  text.dispose();
});

test("an old Off refused after a newer one succeeded does not hide that the text is off", async () => {
  vi.useFakeTimers();
  const video = { mediaId: "_m7" } as HTMLVideoElement & { mediaId?: string };
  const offs: ((ok: boolean) => void)[] = [];
  const luna = fakeLuna((method, { enable }) =>
    method === "subscribe" || enable === false
      ? undefined
      : { returnValue: true },
  );
  const text = nativeText(
    video,
    () => {},
    (method, body, onMessage) => {
      if (body.enable === false)
        offs.push((ok) => onMessage({ returnValue: ok }));
      return luna.call(method, body, onMessage);
    },
  );
  await vi.advanceTimersByTimeAsync(300);
  luna.listeners.get("subscribe")!({
    sourceInfo: {
      programInfo: [
        { subtitleTrackInfo: [{ language: "en" }, { language: "fr" }] },
      ],
    },
  });
  const fr = text.tracks[1];
  text.select(fr, () => {});
  await vi.advanceTimersByTimeAsync(1000);
  text.select(null, () => {});
  text.select(null, () => {});
  offs[1](true);
  offs[0](false);
  const before = luna.calls.length;
  text.select(fr, () => {});
  await vi.advanceTimersByTimeAsync(2000);
  expect(
    luna.calls.slice(before).map(({ body }) => body.index ?? body.enable),
  ).toEqual([true, 0, 1]);
  text.dispose();
});

test("a refused track restores the confirmed one and a newer request makes older answers stale", async () => {
  vi.useFakeTimers();
  const video = { mediaId: "_m3" } as HTMLVideoElement & { mediaId?: string };
  const replies: {
    method: string;
    body: Record<string, unknown>;
    answer: (ok: boolean) => void;
  }[] = [];
  const call: LunaCall = (method, body, onMessage) => {
    if (method !== "subscribe")
      replies.push({
        method,
        body,
        answer: (ok) => onMessage({ returnValue: ok }),
      });
    return () => {};
  };
  const text = nativeText(video, () => {}, call);
  await vi.advanceTimersByTimeAsync(300);
  const sent = () =>
    replies.map(
      ({ method, body }) => `${method}:${String(body.enable ?? body.index)}`,
    );

  const first = vi.fn();
  text.select({ index: 0, language: "fr" }, first);
  replies[0].answer(true);
  await vi.advanceTimersByTimeAsync(500);
  replies[1].answer(true);
  expect(first).toHaveBeenCalledWith(true);

  const refused = vi.fn();
  text.select({ index: 1, language: "en" }, refused);
  replies[2].answer(true);
  await vi.advanceTimersByTimeAsync(500);
  replies[3].answer(false);
  expect(refused).toHaveBeenCalledWith(false);
  // The rollback waits after turning text on, like a normal choice.
  expect(sent().slice(4)).toEqual(["setSubtitleEnable:true"]);
  replies[4].answer(true);
  await vi.advanceTimersByTimeAsync(499);
  expect(sent().slice(4)).toEqual(["setSubtitleEnable:true"]);
  await vi.advanceTimersByTimeAsync(1);
  expect(sent().slice(4)).toEqual(["setSubtitleEnable:true", "selectTrack:0"]);
  replies[5].answer(true);

  const stale = vi.fn();
  text.select({ index: 1, language: "en" }, stale);
  const off = vi.fn();
  text.select(null, off);
  replies[6].answer(true);
  expect(sent().slice(6)).toEqual([
    "setSubtitleEnable:true",
    "setSubtitleEnable:false",
  ]);
  replies[7].answer(true);
  expect(stale).not.toHaveBeenCalled();
  expect(off).toHaveBeenCalledWith(true);
  expect(text.shown).toBe(false);
  text.dispose();
});

test("a track waiting for its delay yields to Off, a newer choice and disposal", async () => {
  vi.useFakeTimers();
  const video = { mediaId: "_m4" } as HTMLVideoElement & { mediaId?: string };
  const replies: {
    method: string;
    body: Record<string, unknown>;
    answer: (ok: boolean) => void;
  }[] = [];
  const call: LunaCall = (method, body, onMessage) => {
    if (method !== "subscribe")
      replies.push({
        method,
        body,
        answer: (ok) => onMessage({ returnValue: ok }),
      });
    return () => {};
  };
  const text = nativeText(video, () => {}, call);
  await vi.advanceTimersByTimeAsync(300);
  const sent = () =>
    replies.map(
      ({ method, body }) => `${method}:${String(body.enable ?? body.index)}`,
    );

  const dropped = vi.fn();
  text.select({ index: 0, language: "fr" }, dropped);
  replies[0].answer(true);
  await vi.advanceTimersByTimeAsync(200);
  const off = vi.fn();
  text.select(null, off);
  replies[1].answer(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(sent()).toEqual(["setSubtitleEnable:true", "setSubtitleEnable:false"]);
  expect(dropped).not.toHaveBeenCalled();
  expect(off).toHaveBeenCalledWith(true);

  text.select({ index: 0, language: "fr" }, () => {});
  replies[2].answer(true);
  await vi.advanceTimersByTimeAsync(500);
  replies[3].answer(true);
  text.select({ index: 1, language: "en" }, () => {});
  replies[4].answer(false);
  // The rollback to track 0 is waiting when a newer choice arrives.
  replies[5].answer(true);
  await vi.advanceTimersByTimeAsync(200);
  const latest = vi.fn();
  text.select({ index: 1, language: "en" }, latest);
  await vi.advanceTimersByTimeAsync(1000);
  expect(sent().slice(2)).toEqual([
    "setSubtitleEnable:true",
    "selectTrack:0",
    "setSubtitleEnable:true",
    "setSubtitleEnable:true",
    "setSubtitleEnable:true",
  ]);

  replies[6].answer(true);
  await vi.advanceTimersByTimeAsync(200);
  text.dispose();
  await vi.advanceTimersByTimeAsync(1000);
  expect(sent()).toHaveLength(7);
  expect(latest).not.toHaveBeenCalled();

  // An enable reply already queued at disposal cannot continue or report.
  for (const ok of [true, false]) {
    const other = nativeText(video, () => {}, call);
    await vi.advanceTimersByTimeAsync(300);
    const late = vi.fn();
    other.select({ index: 0, language: "fr" }, late);
    const queued = replies.at(-1)!;
    other.dispose();
    const before = replies.length;
    queued.answer(ok);
    await vi.advanceTimersByTimeAsync(1000);
    expect(replies).toHaveLength(before);
    expect(late).not.toHaveBeenCalled();
  }
});

test("native text reports a refused call, a missing media id and a missing bridge", async () => {
  vi.useFakeTimers();
  const video = { mediaId: "_m2" } as HTMLVideoElement & { mediaId?: string };
  const luna = fakeLuna((method) =>
    method === "subscribe"
      ? undefined
      : { returnValue: false, errorCode: -1, errorText: "private detail" },
  );
  const text = nativeText(video, () => {}, luna.call);
  await vi.advanceTimersByTimeAsync(300);
  const done = vi.fn();
  text.select({ index: 0, language: "fr" }, done);
  await vi.advanceTimersByTimeAsync(0);
  expect(done).toHaveBeenCalledWith(false);
  expect(text.detail).toContain("dernier setSubtitleEnable refus -1");
  text.dispose();

  const absent = nativeText({} as HTMLVideoElement, () => {}, luna.call);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(absent.status).toBe("mediaId absent");
  absent.dispose();

  expect(nativeText({} as HTMLVideoElement, () => {}, undefined).status).toBe(
    "luna indisponible",
  );
});

test("the look follows every activation, and a TV that refuses it changes nothing else", async () => {
  vi.useFakeTimers();
  const styles = /^setSubtitle(?:FontSize|Background)/;
  let answersStyle: unknown = { returnValue: true };
  const luna = fakeLuna((method) =>
    method === "subscribe"
      ? {
          sourceInfo: {
            programInfo: [{ subtitleTrackInfo: [{ language: "fr" }] }],
          },
        }
      : styles.test(method)
        ? answersStyle
        : { returnValue: true },
  );
  const video = { mediaId: "_m9", currentTime: 0 } as HTMLVideoElement & {
    mediaId?: string;
  };
  let shown = "";
  const text = nativeText(
    video,
    () => {},
    luna.call,
    () => {
      shown = text.detail;
    },
  );
  const sent = (from: number) =>
    luna.calls.slice(from).map(({ method }) => method);
  text.style({ size: 0, background: 219 });
  await vi.advanceTimersByTimeAsync(300);
  // The TV's text was never turned on, so its look is not touched either.
  expect(sent(0)).toEqual(["subscribe", "unsubscribe"]);
  expect(text.detail).not.toContain("style TV");

  const done = vi.fn();
  text.select(text.tracks[0], done);
  await vi.advanceTimersByTimeAsync(500);
  const activation = [
    "setSubtitleEnable",
    "setSubtitleFontSize",
    "setSubtitleBackgroundColor",
    "setSubtitleBackgroundOpacity",
  ];
  expect(sent(2)).toEqual([...activation, "selectTrack"]);
  expect(done).toHaveBeenLastCalledWith(true);

  // Refused after a jump, then left unanswered on the way back from Off.
  answersStyle = { returnValue: false, errorCode: -1 };
  let from = luna.calls.length;
  text.reapply();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent(from)).toEqual(activation);
  expect(text.detail).toContain("dernier setSubtitleEnable ok");
  expect(text.detail).toContain(
    "style TV [taille 0 refus, noir refus, fond 219 refus]",
  );
  text.select(null, done);
  await vi.advanceTimersByTimeAsync(0);
  from = luna.calls.length;
  text.style({ size: 1, background: 0 });
  expect(sent(from)).toEqual([]);

  answersStyle = undefined;
  done.mockClear();
  text.select(text.tracks[0], done);
  await vi.advanceTimersByTimeAsync(500);
  expect(luna.calls.slice(from).map(({ body }) => body)).toEqual([
    { mediaId: "_m9", enable: true },
    { mediaId: "_m9", fontSize: 1 },
    { mediaId: "_m9", bgOpacity: 0 },
    { mediaId: "_m9", type: "text", index: 0 },
  ]);
  expect(done).toHaveBeenLastCalledWith(true);
  expect(text.detail).toContain("dernier selectTrack ok");
  const waiting = "style TV [taille 1 attente, fond 0 attente]";
  expect(text.detail).toContain(waiting);

  // The next activation gives up on those answers and shows the new ones as awaited at once.
  const unanswered = () =>
    luna.calls.filter(({ method }) => styles.test(method)).length -
    luna.cancelled.filter((method) => styles.test(method)).length;
  expect(unanswered()).toBe(2);
  answersStyle = { returnValue: true };
  text.style({ size: 1, background: 0 });
  await vi.advanceTimersByTimeAsync(0);
  expect(shown).toContain("style TV [taille 1 ok, fond 0 ok]");
  answersStyle = undefined;
  for (let jump = 0; jump < 3; jump++) {
    text.reapply();
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(unanswered()).toBe(2);
  expect(shown).toContain(waiting);
});

test("a look changed while the TV turns its text on or off waits for the answer", async () => {
  vi.useFakeTimers();
  const luna = fakeLuna((method) =>
    method === "subscribe"
      ? {
          sourceInfo: {
            programInfo: [{ subtitleTrackInfo: [{ language: "fr" }] }],
          },
        }
      : method === "setSubtitleEnable"
        ? undefined
        : { returnValue: true },
  );
  const video = { mediaId: "_m10", currentTime: 0 } as HTMLVideoElement & {
    mediaId?: string;
  };
  const text = nativeText(video, () => {}, luna.call);
  const answer = (returnValue: boolean) =>
    luna.listeners.get("setSubtitleEnable")?.({ returnValue });
  text.style({ size: 0, background: 0 });
  await vi.advanceTimersByTimeAsync(300);

  let from = luna.calls.length;
  const sizes = () =>
    luna.calls
      .slice(from)
      .flatMap(({ body }) => ("fontSize" in body ? [body.fontSize] : []));
  text.select(text.tracks[0], () => {});
  text.style({ size: 1, background: 0 });
  expect(sizes()).toEqual([]);
  answer(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(sizes()).toEqual([1]);

  from = luna.calls.length;
  text.select(null, () => {});
  text.style({ size: 0, background: 0 });
  expect(sizes()).toEqual([]);
  // Refused: the TV still shows its text, which then takes the look chosen meanwhile.
  answer(false);
  expect(sizes()).toEqual([0]);

  from = luna.calls.length;
  text.select(null, () => {});
  answer(true);
  text.style({ size: 1, background: 0 });
  expect(sizes()).toEqual([]);
});
