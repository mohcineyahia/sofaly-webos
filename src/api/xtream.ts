import { XtreamError } from "./errors.ts";

export const ACTIONS = [
  "get_vod_categories",
  "get_vod_streams",
  "get_vod_info",
  "get_series_categories",
  "get_series",
  "get_series_info",
] as const;

export type Action = (typeof ACTIONS)[number];

export interface Account {
  /** Normalized server address returned by `parseServer`. */
  server: string;
  username: string;
  password: string;
}

export const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Normalizes a typed server address to `http(s)://host[:port][/path]` without a trailing
 * slash. Returns null for other schemes, embedded credentials, queries or fragments.
 */
export function parseServer(input: string): string | null {
  const text = input.trim();
  // The URL parser drops tabs and line breaks, which could move the host.
  if (/[\t\n\r]/.test(text)) return null;
  // A scheme must be followed by "//" and a host; without a scheme, a colon is accepted
  // only before a numeric port or inside a bracketed IPv6 literal. Typos such as
  // "https:/host" or a bare path are rejected instead of becoming another host.
  const explicit = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  if (explicit && !/^[a-z][a-z0-9+.-]*:\/\/[^/\\]/i.test(text)) return null;
  if (!explicit) {
    if (!text || /^[/\\]/.test(text)) return null;
    const bracketed = /^\[[0-9a-f:.]+\](?::\d+)?(?:\/|$)/i.test(text);
    const port = /^[^:/[\]]+:\d+(?:\/|$)/.test(text);
    if (/^[^/]*:/.test(text) && !bracketed && !port) return null;
  }
  const withScheme = explicit ? text : `http://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname || url.username || url.password || url.search || url.hash) {
    return null;
  }
  if (/[?#]/.test(text)) return null;
  const path = url.pathname
    .replace(/\/+$/, "")
    .replace(/\/player_api\.php$/i, "");
  return `${url.protocol}//${url.host}${path}`;
}

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * Calls one catalog action and returns the decoded JSON. Each call waits at most
 * `timeoutMs` (10 s by default), never retries, and ignores any reply that arrives after
 * cancellation. Failures are `XtreamError`s without addresses or credentials.
 */
export async function callAction(
  account: Account,
  action: Action,
  params: Record<string, string> = {},
  options: RequestOptions = {},
): Promise<unknown> {
  const {
    signal,
    timeoutMs = REQUEST_TIMEOUT_MS,
    fetch: fetchImpl = fetch,
  } = options;
  if (signal?.aborted) throw new XtreamError("canceled");

  const query = new URLSearchParams({
    ...params,
    username: account.username,
    password: account.password,
    action,
  });
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  // Settles the call as soon as the request is aborted, even if the fetch never does.
  const aborted = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener("abort", () => reject(new Error()), {
      once: true,
    });
  });
  aborted.catch(() => {});

  const failure = (fallback: XtreamError) => {
    if (signal?.aborted) return new XtreamError("canceled");
    if (timedOut) return new XtreamError("timeout");
    return fallback;
  };

  try {
    let text: string;
    let statusKind: "refused" | "unavailable" = "unavailable";
    try {
      const response = await Promise.race([
        fetchImpl(`${account.server}/player_api.php?${query}`, {
          signal: controller.signal,
          credentials: "omit",
          cache: "no-store",
          // A redirect could carry the credentials to another origin.
          redirect: "error",
        }),
        aborted,
      ]);
      if (!response.ok) {
        // The status alone decides; an error body is never read.
        void response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) {
          statusKind = "refused";
        }
        throw new Error();
      }
      text = await Promise.race([response.text(), aborted]);
    } catch {
      // Always a fresh error: whatever was thrown may carry the request address.
      throw failure(new XtreamError(statusKind));
    }
    if (signal?.aborted || timedOut)
      throw failure(new XtreamError("unavailable"));

    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new XtreamError("invalid");
    }
    if (isRefusal(data)) throw new XtreamError("refused");
    return data;
  } finally {
    clearTimeout(timer);
    controller.abort();
    signal?.removeEventListener("abort", cancel);
  }
}

function isRefusal(data: unknown): boolean {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const info = (data as { user_info?: { auth?: unknown } }).user_info;
  return info?.auth === 0 || info?.auth === "0";
}
