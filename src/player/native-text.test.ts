import { afterEach, expect, test, vi } from "vitest";
import { nativeText, nativeTracksOf, type LunaCall } from "./native-text";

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
    { index: 0, language: "fre" },
    { index: 1, language: "" },
    { index: 2, language: "" },
  ]);
  expect(nativeTracksOf({ returnValue: true })).toBeUndefined();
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

  const done = vi.fn();
  text.select(text.tracks[1], done);
  await vi.advanceTimersByTimeAsync(0);
  expect(luna.calls.slice(1)).toEqual([
    { method: "setSubtitleEnable", body: { mediaId: "_m1", enable: true } },
    { method: "selectTrack", body: { mediaId: "_m1", type: "text", index: 1 } },
  ]);
  expect(done).toHaveBeenCalledWith(true);

  text.select(null, done);
  await vi.advanceTimersByTimeAsync(0);
  expect(luna.calls.at(-1)).toEqual({
    method: "setSubtitleEnable",
    body: { mediaId: "_m1", enable: false },
  });
  text.dispose();
  expect(luna.cancelled).toContain("subscribe");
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
  expect(text.status).toBe("erreur setSubtitleEnable -1");
  text.dispose();

  const absent = nativeText({} as HTMLVideoElement, () => {}, luna.call);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(absent.status).toBe("mediaId absent");
  absent.dispose();

  expect(nativeText({} as HTMLVideoElement, () => {}, undefined).status).toBe(
    "luna indisponible",
  );
});
