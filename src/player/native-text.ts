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
  /** Shows a track, or hides native text with null; reports the pipeline's answer. */
  select(track: NativeTextTrack | null, done: (ok: boolean) => void): void;
  /** Re-applies visibility, for example after a seek. */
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
  let visible = false;
  let current: NativeTextTrack | null = null;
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
            tracks = found;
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

  return {
    get tracks() {
      return tracks;
    },
    get status() {
      return status;
    },
    select(track, done) {
      if (!track) {
        if (!visible && !current) {
          done(true);
          return;
        }
        request("setSubtitleEnable", { enable: false }, (ok) => {
          if (ok) {
            visible = false;
            current = null;
          }
          done(ok);
        });
        return;
      }
      request("setSubtitleEnable", { enable: true }, (enabled) => {
        if (!enabled) {
          done(false);
          return;
        }
        visible = true;
        request(
          "selectTrack",
          { type: "text", index: track.index },
          (selected) => {
            if (selected) current = track;
            done(selected);
          },
        );
      });
    },
    reapply() {
      if (current) request("setSubtitleEnable", { enable: visible });
    },
    dispose() {
      disposed = true;
      stopDiscovery();
      for (const cancel of pending) cancel();
      pending.clear();
    },
  };
}
