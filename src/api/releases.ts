/** The public GitHub API endpoint of the latest published release; read without a token. */
export const LATEST_RELEASE_URL =
  "https://api.github.com/repos/mohcineyahia/sofaly-webos/releases/latest";

export interface Release {
  /** "1.2.3" */
  version: string;
  /** "v1.2.3", the tag the PC command installs. */
  tag: string;
}

const TAG = /^v(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const VERSION = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

/** Whether `candidate` ("1.2.3") is a later version than `current`; false if either is malformed. */
export function isNewer(candidate: string, current: string): boolean {
  const next = VERSION.exec(candidate);
  const now = VERSION.exec(current);
  if (!next || !now) return false;
  for (let i = 1; i <= 3; i++) {
    const difference = Number(next[i]) - Number(now[i]);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/**
 * Reads the latest release. Offline, slow, rate-limited or malformed answers resolve null,
 * never an error: the check is a courtesy and must stay quiet.
 */
export async function fetchLatestRelease(
  fetcher: typeof fetch,
  timeoutMs = 8_000,
): Promise<Release | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(LATEST_RELEASE_URL, {
      headers: { Accept: "application/vnd.github+json" },
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { tag_name?: unknown } | null;
    const tag = body?.tag_name;
    if (typeof tag !== "string") return null;
    const match = TAG.exec(tag);
    return match ? { version: tag.slice(1), tag } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
