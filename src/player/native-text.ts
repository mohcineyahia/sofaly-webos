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

export type NativeTextTrack = {
  index: number;
  language: string;
  /** A short codec or type reported by the TV, "?" when unreadable, "" when absent. */
  format?: string;
  /** Known schema field names reported for this track, for the diagnostic line only. */
  fields?: string[];
  /** How many other field names the track reported; their names are never shown. */
  otherFields?: number;
};

// Codec identifiers only: any other value, even code-shaped, is shown as "?".
const CODECS = new Set(
  (
    "srt subrip ass ssa s_text/ass s_text/ssa s_text/utf8 s_text/webvtt webvtt vtt " +
    "pgs s_hdmv/pgs hdmv_pgs_subtitle dvdsub dvd_subtitle s_vobsub vobsub dvbsub " +
    "dvb_subtitle mov_text tx3g ttml smi sami"
  ).split(" "),
);
const GENERIC = new Set(["text", "bitmap", "image"]);

/** Whether a saved identity contains only a format that the TV parser can emit. */
export function isNativeTextFormat(value: string): boolean {
  return (
    value === "" ||
    value === "?" ||
    CODECS.has(value) ||
    GENERIC.has(value) ||
    (/^(?:0|[1-9]\d{0,2})$/.test(value) && Number(value) < 256)
  );
}

const FORMAT_KEYS = ["codec", "codecType", "format", "subtitleType", "type"];
// Only these field names are shown; an unexpected key could carry a private name.
const KNOWN_FIELDS = new Set([
  "language",
  "index",
  "id",
  "pid",
  "trackId",
  ...FORMAT_KEYS,
  "title",
  "name",
  "default",
  "forced",
  "external",
]);

function formatOf(track: Record<string, unknown>) {
  let present = false;
  let generic = "";
  let code = "";
  // A named codec anywhere wins over a generic label or a numeric code.
  for (const key of FORMAT_KEYS) {
    const value = track[key];
    if (value === undefined || value === null || value === "") continue;
    present = true;
    if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value < 256
    ) {
      code ||= String(value);
      continue;
    }
    if (typeof value !== "string") continue;
    const lower = value.toLowerCase();
    if (CODECS.has(lower)) return lower;
    if (GENERIC.has(lower)) generic ||= lower;
  }
  return generic || code || (present ? "?" : "");
}

/** Whether the TV itself names the track as SRT or WebVTT. */
export function isPlainText({ format = "" }: Pick<NativeTextTrack, "format">) {
  return /^(?:srt|subrip|vtt|(?:s_text\/)?(?:utf8|webvtt))$/.test(format);
}

/** Whether the TV names the track as text of any kind, not as an image or nothing known. */
export function isText(track: Pick<NativeTextTrack, "format">) {
  return (
    isPlainText(track) ||
    /^(?:text|(?:s_text\/)?(?:ass|ssa))$/.test(track.format ?? "")
  );
}

/** Whether the TV's description leaves room for text Sofaly reads; it often says only "text". */
export function maybeReadable(track: Pick<NativeTextTrack, "format">) {
  return isText(track) || /^(?:|\?|\d+)$/.test(track.format ?? "");
}

/** The embedded text tracks announced in a pipeline message, if it describes the source. */
export function nativeTracksOf(message: LunaMessage) {
  const source = message.sourceInfo as
    { programInfo?: { subtitleTrackInfo?: unknown }[] } | undefined;
  const program = Array.isArray(source?.programInfo)
    ? source.programInfo[0]
    : undefined;
  if (!program || typeof program !== "object") return undefined;
  // A message without a subtitle inventory says nothing; an explicit empty list means none.
  if (!Array.isArray(program.subtitleTrackInfo)) return undefined;
  const list = program.subtitleTrackInfo as unknown[];
  return list.map((track, index): NativeTextTrack => {
    const info =
      track && typeof track === "object"
        ? (track as Record<string, unknown>)
        : {};
    const language = info.language;
    const keys = Object.keys(info);
    const fields = keys.filter((key) => KNOWN_FIELDS.has(key));
    return {
      index,
      language:
        typeof language === "string" && language !== "(null)" ? language : "",
      format: formatOf(info),
      fields,
      otherFields: keys.length - fields.length,
    };
  });
}

const POLL_MS = 300;
const DISCOVERY_MS = 30_000;
const MAX_RETRIES = 3;
const MAX_MESSAGES = 30;
const DETAIL_MS = 1000;
const SELECT_DELAY_MS = 500;

/** The look asked of the TV for the text it draws. */
export interface NativeStyle {
  /** The TV's own steps, from 0 (smallest) to 4; it starts each video at 2. */
  size: number;
  /** Opacity of the black box behind the text, from 0 (none) to 255. */
  background: number;
}

export interface NativeText {
  readonly tracks: readonly NativeTextTrack[];
  /** Short, title-free discovery state for the diagnostic line. */
  readonly status: string;
  /** Title-free subscription and last-call details for the diagnostic line. */
  readonly detail: string;
  /** Whether native text may be on screen, including while a request is unanswered. */
  readonly shown: boolean;
  /** Whether discovery failed and may be tried again. */
  readonly canRetry: boolean;
  /**
   * Shows a track, or hides native text with null, and reports the pipeline's answer. A
   * newer call makes older answers stale. A refused step restores the last confirmed state.
   */
  select(track: NativeTextTrack | null, done: (ok: boolean) => void): void;
  /** Drops any unconfirmed request and restores the last confirmed state. */
  abandon(): void;
  /** Sends the confirmed track again, for example after a seek. */
  reapply(): void;
  /**
   * Sets the look of TV-drawn text: now if the TV confirmed that it is on, and after each
   * activation.
   * Best effort: a refusal only shows in the diagnostic line.
   */
  style(wanted: NativeStyle): void;
  /** Starts discovery again after an error or a missing media id. */
  retry(): void;
  dispose(): void;
}

function clock(seconds: number) {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function nativeText(
  video: HTMLVideoElement,
  onTracks: () => void,
  call: LunaCall | undefined = palmLuna(),
  onDetail: () => void = () => {},
): NativeText {
  let tracks: NativeTextTrack[] = [];
  let status = call ? "attente mediaId" : "luna indisponible";
  let mediaId = "";
  // The last track the pipeline confirmed, and whether any text may still be visible.
  let applied: NativeTextTrack | null = null;
  let shown = false;
  /** Whether text was ever turned on: until then the TV draws none. */
  let used = false;
  // The track the TV itself still holds, and whether its text was turned off since.
  let chosen: number | undefined;
  let off = false;
  /** How the TV answered each step of the last return to a track it already held. */
  let back: string[] = [];
  let generation = 0;
  let disposed = false;
  let retries = 0;
  let subscription: (() => void) | undefined;
  let listening: object | undefined;
  let subscriptionState = "aucun";
  let messages = 0;
  let lastCall = "aucun";
  let callSequence = 0;
  let reapplied = 0;
  let look: NativeStyle | undefined;
  let sentLook: NativeStyle | undefined;
  /** What the TV confirmed, unlike `shown`: the look is only sent while its text is on. */
  let confirmed: "off" | "on" | "stopping" = "off";
  /** How the TV answered each call of the latest styling. */
  let styled: { name: string; answer: string; drop?: () => void }[] = [];
  const pending = new Set<() => void>();
  let poll: ReturnType<typeof setInterval> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let detailTimer: ReturnType<typeof setTimeout> | undefined;
  let selectTimer: ReturnType<typeof setTimeout> | undefined;

  /** Refreshes an open panel at most once per second while pipeline messages stream in. */
  function detailSoon() {
    if (detailTimer !== undefined) return;
    detailTimer = setTimeout(() => {
      detailTimer = undefined;
      if (!disposed) onDetail();
    }, DETAIL_MS);
  }

  const stopDiscovery = () => {
    clearInterval(poll);
    clearTimeout(deadline);
    poll = deadline = undefined;
  };

  /** Returns how to give up on the answer. */
  function request(
    method: string,
    parameters: Record<string, unknown>,
    done?: (ok: boolean) => void,
    tracked = method !== "unsubscribe",
  ): (() => void) | undefined {
    if (!call || !mediaId || disposed) {
      done?.(false);
      return;
    }
    let cancel: (() => void) | undefined;
    let answered = false;
    const sentAt = clock(video.currentTime);
    // Only the latest subtitle call reports, so an older reply cannot hide a refusal.
    const sequence = tracked ? ++callSequence : 0;
    const report = (text: string) => {
      if (!tracked || sequence !== callSequence) return;
      lastCall = `${method} ${text} ${sentAt}`;
      onDetail();
    };
    report("attente");
    const finish = (message: LunaMessage) => {
      if (answered) return;
      answered = true;
      if (cancel) {
        pending.delete(cancel);
        cancel();
      }
      const ok = message.returnValue === true;
      const code =
        typeof message.errorCode === "number" ? ` ${message.errorCode}` : "";
      report(ok ? "ok" : `refus${code}`);
      done?.(ok);
    };
    try {
      cancel = call(method, { mediaId, ...parameters }, finish);
      if (answered) cancel();
      else pending.add(cancel);
    } catch {
      if (!answered) {
        report("exception");
        done?.(false);
      }
    }
    return () => {
      if (answered || !cancel) return;
      answered = true;
      pending.delete(cancel);
      cancel();
    };
  }

  /**
   * Asks for the wanted look. The TV may drop it whenever text is turned on, so this follows
   * each activation. An accepted call does not prove that the picture changed.
   */
  function applyStyle() {
    if (!look) return;
    sentLook = look;
    // Unanswered calls must not pile up over a long playback.
    for (const { drop } of styled) drop?.();
    const answers: typeof styled = [];
    styled = answers;
    const send = (
      name: string,
      method: string,
      parameters: Record<string, unknown>,
    ) => {
      const step: (typeof styled)[number] = { name, answer: "attente" };
      answers.push(step);
      step.drop = request(
        method,
        parameters,
        (ok) => {
          step.answer = ok ? "ok" : "refus";
          if (!disposed && styled === answers) onDetail();
        },
        false,
      );
    };
    const { size, background } = look;
    send(`taille ${size}`, "setSubtitleFontSize", { fontSize: size });
    if (background)
      send("noir", "setSubtitleBackgroundColor", { bgColor: "black" });
    send(`fond ${background}`, "setSubtitleBackgroundOpacity", {
      bgOpacity: background,
    });
    onDetail();
  }

  /** Ends the pipeline subscription; the working reference keeps it open only for the list. */
  function closeSubscription() {
    listening = undefined;
    if (!subscription) return;
    const cancel = subscription;
    subscription = undefined;
    pending.delete(cancel);
    try {
      cancel();
    } catch {
      // Already closed.
    }
    subscriptionState = "fermé";
    request("unsubscribe", {});
  }

  function subscribe() {
    if (!call) return;
    subscriptionState = "ouvert";
    const token = {};
    listening = token;
    let heard = 0;
    try {
      const cancel = call(
        "subscribe",
        { mediaId, subscribe: true },
        (message) => {
          if (disposed || listening !== token) return;
          messages++;
          heard++;
          const found = nativeTracksOf(message);
          if (!found && heard >= MAX_MESSAGES) {
            // The working reference also gives up after a bounded number of messages.
            status = "sans liste";
            closeSubscription();
            onTracks();
            return;
          }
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
            closeSubscription();
            onTracks();
          } else if (
            message.returnValue === false &&
            typeof message.errorCode === "number"
          ) {
            status = `erreur subscribe ${message.errorCode}`;
            closeSubscription();
            onTracks();
          } else detailSoon();
        },
      );
      if (listening === token) {
        subscription = cancel;
        pending.add(cancel);
      } else {
        // Closed by a reply that arrived before the call returned.
        cancel();
        subscriptionState = "fermé";
        request("unsubscribe", {});
      }
    } catch {
      subscription = undefined;
      subscriptionState = "erreur";
      status = "erreur subscribe";
      onTracks();
    }
  }

  function discover() {
    if (!call) return;
    stopDiscovery();
    const found = () => {
      const id = (video as { mediaId?: unknown }).mediaId;
      if (disposed || typeof id !== "string" || !id) return;
      mediaId = id;
      stopDiscovery();
      status = "attente pistes";
      subscribe();
      onTracks();
    };
    poll = setInterval(found, POLL_MS);
    deadline = setTimeout(() => {
      stopDiscovery();
      if (!mediaId) {
        status = "mediaId absent";
        onTracks();
      }
    }, DISCOVERY_MS);
  }

  discover();

  /**
   * Turns text on, then chooses the track after the delay the working reference uses,
   * since the TV may reset a track chosen at once. A newer request or disposal cancels it.
   *
   * On the C5, text turned off then on again with the same track stayed invisible although
   * both calls succeeded, while going through another track is known to work: do that then.
   */
  function enableThenSelect(
    run: number,
    track: NativeTextTrack,
    done?: (ok: boolean) => void,
  ) {
    const live = () => run === generation;
    const returning = off && chosen === track.index;
    const other = returning
      ? tracks.find(({ index }) => index !== track.index)
      : undefined;
    if (returning) back = [];
    const note = (step: string, ok: boolean) => {
      if (!returning) return;
      back.push(`${step} ${ok ? "ok" : "refus"}`);
      onDetail();
    };
    const later = (next: () => void) => {
      clearTimeout(selectTimer);
      selectTimer = setTimeout(() => {
        selectTimer = undefined;
        if (!disposed && live()) next();
      }, SELECT_DELAY_MS);
    };
    const choose = ({ index }: NativeTextTrack, next: (ok: boolean) => void) =>
      request("selectTrack", { type: "text", index }, (ok) => {
        if (ok) chosen = index;
        if (live()) next(ok);
      });
    const finish = () =>
      choose(track, (ok) => {
        note("piste", ok);
        if (ok) off = false;
        done?.(ok);
      });
    clearTimeout(selectTimer);
    request("setSubtitleEnable", { enable: true }, (enabled) => {
      if (!live()) return;
      note("activation", enabled);
      if (!enabled) return done?.(false);
      confirmed = "on";
      applyStyle();
      later(() => {
        if (!other) return finish();
        choose(other, (ok) => {
          note("autre piste", ok);
          later(finish);
        });
      });
    });
  }

  /** Turns text off. It counts as off until the TV refuses the latest request. */
  function disable(done: (ok: boolean) => void) {
    off = true;
    if (confirmed === "on") confirmed = "stopping";
    const run = generation;
    request("setSubtitleEnable", { enable: false }, (ok) => {
      if (run === generation) {
        if (ok) confirmed = "off";
        else {
          off = false;
          if (confirmed === "stopping") {
            confirmed = "on";
            if (sentLook !== look) applyStyle();
          }
        }
      }
      done(ok);
    });
  }

  /** Brings the pipeline back to the confirmed state; later requests stay authoritative. */
  function restore() {
    if (applied) {
      shown = true;
      enableThenSelect(generation, applied);
    } else if (shown) {
      clearTimeout(selectTimer);
      const run = generation;
      disable((ok) => {
        if (ok && run === generation) shown = false;
      });
    }
  }

  const failed = () =>
    status.startsWith("erreur") ||
    status === "mediaId absent" ||
    status === "sans liste";

  return {
    get tracks() {
      return tracks;
    },
    get status() {
      return status;
    },
    get detail() {
      if (!call) return "";
      const text = shown ? "activé" : used ? "coupé" : "jamais activé";
      return `texte TV ${text} · abonnement ${subscriptionState} · messages ${messages} · dernier ${lastCall} · réapplications ${reapplied}${back.length ? ` · retour TV [${back.join(", ")}]` : ""}${styled.length ? ` · style TV [${styled.map(({ name, answer }) => `${name} ${answer}`).join(", ")}]` : ""}`;
    },
    get shown() {
      return shown;
    },
    get canRetry() {
      return !!call && !disposed && failed() && retries < MAX_RETRIES;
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
        disable(
          current((ok) => {
            if (!ok) return done(false);
            shown = false;
            applied = null;
            done(true);
          }),
        );
        return;
      }
      shown = used = true;
      enableThenSelect(run, track, (ok) => {
        if (!ok) return fail();
        applied = track;
        done(true);
      });
    },
    abandon() {
      generation++;
      restore();
    },
    reapply() {
      if (!applied) return;
      reapplied++;
      onDetail();
      // Like the working reference: only turn the text back on, never choose the track again.
      const run = generation;
      request("setSubtitleEnable", { enable: true }, (ok) => {
        if (ok && run === generation) applyStyle();
      });
    },
    style(wanted) {
      look = wanted;
      if (confirmed === "on") applyStyle();
    },
    retry() {
      if (!this.canRetry) return;
      retries++;
      closeSubscription();
      if (mediaId) {
        status = "attente pistes";
        subscribe();
        onTracks();
      } else {
        status = "attente mediaId";
        discover();
        onTracks();
      }
    },
    dispose() {
      disposed = true;
      // Replies already queued must not continue a sequence or notify the caller.
      generation++;
      stopDiscovery();
      clearTimeout(detailTimer);
      clearTimeout(selectTimer);
      subscription = undefined;
      for (const cancel of pending) cancel();
      pending.clear();
    },
  };
}
