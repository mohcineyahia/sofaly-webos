/**
 * Embedded subtitles drawn by the TV's own media pipeline. On the C5 the browser does not
 * expose embedded MKV text through `textTracks`, so this unsupported `com.webos.media`
 * path is only a fallback. It downloads nothing and the native player draws the text.
 */

export type LunaMessage = Record<string, unknown>;
export type LunaCall = (
  method: string,
  parameters: Record<string, unknown>,
  onMessage: (message: LunaMessage) => void,
) => () => void;

interface PalmBridge {
  onservicecallback: ((text: string) => void) | null;
  call(uri: string, payload: string): void;
  cancel(): void;
}

export function palmLuna(): LunaCall | undefined {
  const Bridge = (globalThis as { PalmServiceBridge?: new () => PalmBridge })
    .PalmServiceBridge;
  if (typeof Bridge !== "function") return undefined;
  return (method, parameters, onMessage) => {
    const bridge = new Bridge();
    bridge.onservicecallback = (text) => {
      try {
        const value: unknown = JSON.parse(text);
        if (value && typeof value === "object") onMessage(value as LunaMessage);
      } catch {
        // An unreadable reply is treated like no reply.
      }
    };
    bridge.call(`luna://com.webos.media/${method}`, JSON.stringify(parameters));
    return () => {
      try {
        bridge.cancel();
      } catch {
        // Already closed.
      }
    };
  };
}

export type NativeTextTrack = { index: number; language: string };

/** The embedded text tracks announced in a pipeline message, if it describes the source. */
export function nativeTracksOf(message: LunaMessage) {
  const source = message.sourceInfo as
    { programInfo?: { subtitleTrackInfo?: unknown }[] } | undefined;
  const program = Array.isArray(source?.programInfo)
    ? source.programInfo[0]
    : undefined;
  if (!program || typeof program !== "object") return undefined;
  const list = Array.isArray(program.subtitleTrackInfo)
    ? (program.subtitleTrackInfo as unknown[])
    : [];
  return list.map((track, index): NativeTextTrack => {
    const language = (track as { language?: unknown } | null)?.language;
    return {
      index,
      language:
        typeof language === "string" && language !== "(null)" ? language : "",
    };
  });
}

const POLL_MS = 300;
const DISCOVERY_MS = 30_000;

export interface NativeText {
  readonly tracks: readonly NativeTextTrack[];
  /** Short, title-free state for the diagnostic line. */
  readonly status: string;
  /** Whether native text may be on screen, including while a request is unanswered. */
  readonly shown: boolean;
  /**
   * Shows a track, or hides native text with null, and reports the pipeline's answer. A
   * newer call makes older answers stale. A refused step restores the last confirmed state.
   */
  select(track: NativeTextTrack | null, done: (ok: boolean) => void): void;
  /** Drops any unconfirmed request and restores the last confirmed state. */
  abandon(): void;
  /** Re-applies the confirmed state, for example after a seek. */
  reapply(): void;
  dispose(): void;
}

export function nativeText(
  video: HTMLVideoElement,
  onTracks: () => void,
  call: LunaCall | undefined = palmLuna(),
): NativeText {
  let tracks: NativeTextTrack[] = [];
  let status = call ? "attente mediaId" : "luna indisponible";
  let mediaId = "";
  // The last track the pipeline confirmed, and whether any text may still be visible.
  let applied: NativeTextTrack | null = null;
  let shown = false;
  let generation = 0;
  let disposed = false;
  const pending = new Set<() => void>();
  let poll: ReturnType<typeof setInterval> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;

  const stopDiscovery = () => {
    clearInterval(poll);
    clearTimeout(deadline);
    poll = deadline = undefined;
  };

  function request(
    method: string,
    parameters: Record<string, unknown>,
    done?: (ok: boolean) => void,
  ) {
    if (!call || !mediaId || disposed) {
      done?.(false);
      return;
    }
    let cancel: (() => void) | undefined;
    let answered = false;
    const finish = (message: LunaMessage) => {
      if (answered) return;
      answered = true;
      if (cancel) {
        pending.delete(cancel);
        cancel();
      }
      if (message.returnValue !== true && typeof message.errorCode === "number")
        status = `erreur ${method} ${message.errorCode}`;
      done?.(message.returnValue === true);
    };
    try {
      cancel = call(method, { mediaId, ...parameters }, finish);
      if (answered) cancel();
      else pending.add(cancel);
    } catch {
      if (!answered) done?.(false);
    }
  }

  function subscribe() {
    if (!call) return;
    try {
      const cancel = call(
        "subscribe",
        { mediaId, subscribe: true },
        (message) => {
          if (disposed) return;
          const found = nativeTracksOf(message);
          if (found) {
            // Keep identities stable so an open panel keeps its focus.
            tracks = found.map(
              (track) =>
                tracks.find(
                  (known) =>
                    known.index === track.index &&
                    known.language === track.language,
                ) ?? track,
            );
            status = `pistes ${found.length}`;
            onTracks();
          } else if (
            message.returnValue === false &&
            typeof message.errorCode === "number"
          ) {
            status = `erreur subscribe ${message.errorCode}`;
            onTracks();
          }
        },
      );
      pending.add(cancel);
    } catch {
      status = "erreur subscribe";
      onTracks();
    }
  }

  if (call) {
    const discover = () => {
      const id = (video as { mediaId?: unknown }).mediaId;
      if (disposed || typeof id !== "string" || !id) return;
      mediaId = id;
      stopDiscovery();
      status = "attente pistes";
      subscribe();
      onTracks();
    };
    poll = setInterval(discover, POLL_MS);
    deadline = setTimeout(() => {
      stopDiscovery();
      if (!mediaId) {
        status = "mediaId absent";
        onTracks();
      }
    }, DISCOVERY_MS);
  }

  /** Brings the pipeline back to the confirmed state; later requests stay authoritative. */
  function restore() {
    if (applied) {
      const track = applied;
      shown = true;
      request("setSubtitleEnable", { enable: true });
      request("selectTrack", { type: "text", index: track.index });
    } else if (shown) {
      const run = generation;
      request("setSubtitleEnable", { enable: false }, (ok) => {
        if (ok && run === generation) shown = false;
      });
    }
  }
  return {
    get tracks() {
      return tracks;
    },
    get status() {
      return status;
    },
    get shown() {
      return shown;
    },
    select(track, done) {
      const run = ++generation;
      const current = (next: (ok: boolean) => void) => (ok: boolean) => {
        if (run === generation) next(ok);
      };
      const fail = () => {
        restore();
        done(false);
      };
      if (!track) {
        if (!shown) {
          applied = null;
          done(true);
          return;
        }
        request(
          "setSubtitleEnable",
          { enable: false },
          current((ok) => {
            if (!ok) return done(false);
            shown = false;
            applied = null;
            done(true);
          }),
        );
        return;
      }
      shown = true;
      request(
        "setSubtitleEnable",
        { enable: true },
        current((enabled) => {
          if (!enabled) return fail();
          request(
            "selectTrack",
            { type: "text", index: track.index },
            current((selected) => {
              if (!selected) return fail();
              applied = track;
              done(true);
            }),
          );
        }),
      );
    },
    abandon() {
      generation++;
      restore();
    },
    reapply() {
      if (applied) request("setSubtitleEnable", { enable: true });
    },
    dispose() {
      disposed = true;
      stopDiscovery();
      for (const cancel of pending) cancel();
      pending.clear();
    },
  };
}
