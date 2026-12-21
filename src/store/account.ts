import { getSeriesCategories, getVodCategories } from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { Account, RequestOptions } from "../api/xtream";

/** The subset of `localStorage` the store needs, so tests can inject failures. */
export type StorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

export interface ActiveAccount {
  account: Account;
  /** Random identifier that prefixes every key holding this account's local data. */
  scope: string;
}

const ACCOUNT_KEY = "sofaly.account";
const SCOPED = /^sofaly\.([0-9a-f]{16})\./;

export function scopeKey(scope: string, name: string): string {
  return `sofaly.${scope}.${name}`;
}

function newScope(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function decode(raw: string | null): ActiveAccount | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as Record<string, unknown>;
    const { scope, server, username, password } = saved;
    if (
      saved.version === 1 &&
      typeof scope === "string" &&
      /^[0-9a-f]{16}$/.test(scope) &&
      typeof server === "string" &&
      typeof username === "string" &&
      typeof password === "string"
    ) {
      return { scope, account: { server, username, password } };
    }
  } catch {
    // An unreadable record means no usable account; it is left in place, not erased.
  }
  return null;
}

/**
 * Removes every scoped key except those of `keep` and reports whether none remain.
 * Failures leave data unreachable, not mixed.
 */
function clearScopes(storage: StorageLike, keep: string | null): boolean {
  try {
    const doomed: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      const scope = key && SCOPED.exec(key)?.[1];
      if (key && scope && scope !== keep) doomed.push(key);
    }
    for (const key of doomed) {
      try {
        storage.removeItem(key);
      } catch {
        // Keys of another scope are never read, so a failed removal cannot leak into this account.
      }
    }
    return doomed.every((key) => storage.getItem(key) === null);
  } catch {
    // Cleanup runs after the account change is committed; a failing read must not undo
    // the reported outcome. The next launch retries.
    return false;
  }
}
/**
 * Reads the saved account on launch and removes leftovers of a previous account whose
 * cleanup was interrupted.
 */
export function loadAccount(storage: StorageLike): ActiveAccount | null {
  const raw = storage.getItem(ACCOUNT_KEY);
  const active = decode(raw);
  // Without any record, leftovers of a forgotten account are retried; an unreadable
  // record keeps everything in place.
  if (active || raw === null) clearScopes(storage, active?.scope ?? null);
  return active;
}

export type Verification =
  | { status: "confirmed" }
  | { status: "unconfirmed" }
  | { status: "refused" }
  | { status: "unavailable" }
  | { status: "canceled" };

/**
 * Confirms access only with a valid nonempty category list. An empty or unusable reply is
 * "unconfirmed": it proves neither access nor refusal. Nothing is written.
 */
export async function verifyAccess(
  account: Account,
  options: RequestOptions = {},
): Promise<Verification> {
  const canceled = () => options.signal?.aborted === true;
  try {
    for (const read of [getVodCategories, getSeriesCategories]) {
      const list = await read(account, options);
      if (canceled()) return { status: "canceled" };
      if (list.items.length > 0) return { status: "confirmed" };
    }
    return { status: "unconfirmed" };
  } catch (error) {
    if (canceled()) return { status: "canceled" };
    const kind = error instanceof XtreamError ? error.kind : "invalid";
    if (kind === "refused" || kind === "canceled") return { status: kind };
    if (kind === "timeout" || kind === "unavailable")
      return { status: "unavailable" };
    return { status: "unconfirmed" };
  }
}

export type ReplaceOutcome =
  | { status: "switched"; active: ActiveAccount }
  | { status: "not-verified"; verification: Verification }
  | { status: "declined" }
  | { status: "canceled" }
  | { status: "save-failed" };

export interface ReplaceOptions {
  signal?: AbortSignal;
  verify?: (account: Account, options: RequestOptions) => Promise<Verification>;
  /**
   * Asks the viewer to accept the loss of the current account's local data. Called only
   * after the candidate is verified and only when an account is already configured.
   */
  confirm: () => Promise<boolean>;
}

/**
 * Signs in or replaces the account in the C1 order: verify the candidate without touching
 * the active account, obtain consent, save the new account in one write, then clear the
 * old scope. Any cancellation or failure before the save leaves the previous account,
 * and all its data, exactly as it was.
 */
export async function replaceAccount(
  storage: StorageLike,
  candidate: Account,
  options: ReplaceOptions,
): Promise<ReplaceOutcome> {
  const { signal, verify = verifyAccess, confirm } = options;
  // The same snapshot is verified and saved, whatever the caller does meanwhile.
  const account: Account = { ...candidate };
  const verification = await verify({ ...account }, { signal });
  if (signal?.aborted || verification.status === "canceled")
    return { status: "canceled" };
  if (verification.status !== "confirmed")
    return { status: "not-verified", verification };

  const previousRaw = storage.getItem(ACCOUNT_KEY);
  if (decode(previousRaw)) {
    const accepted = await confirm();
    if (signal?.aborted) return { status: "canceled" };
    if (!accepted) return { status: "declined" };
  }
  // Another replacement may have finished while this one waited; never overwrite it.
  if (storage.getItem(ACCOUNT_KEY) !== previousRaw)
    return { status: "canceled" };

  const active: ActiveAccount = {
    scope: newScope(),
    account,
  };
  const raw = JSON.stringify({
    version: 1,
    scope: active.scope,
    ...active.account,
  });
  try {
    storage.setItem(ACCOUNT_KEY, raw);
    if (storage.getItem(ACCOUNT_KEY) !== raw) throw new Error("write not kept");
  } catch {
    restore(storage, previousRaw);
    return { status: "save-failed" };
  }
  clearScopes(storage, active.scope);
  return { status: "switched", active };
}

function restore(storage: StorageLike, previousRaw: string | null) {
  try {
    if (storage.getItem(ACCOUNT_KEY) === previousRaw) return;
    if (previousRaw === null) storage.removeItem(ACCOUNT_KEY);
    else storage.setItem(ACCOUNT_KEY, previousRaw);
  } catch {
    // Nothing more can be done; the next launch reads whatever record survived.
  }
}

/**
 * Records that the server refused this account, so a relaunch keeps it signed out (C1).
 * The marker lives in the account's scope: replacing or forgetting the account removes it.
 * Under a full quota the account's catalog cache gives way: it can be fetched again, and
 * without it a relaunch cannot show a catalog before the server answers. History,
 * favorites and settings stay. Returns whether the marker was kept.
 */
export function markRefused(storage: StorageLike, scope: string): boolean {
  const key = scopeKey(scope, "refused");
  const write = () => {
    try {
      storage.setItem(key, "1");
      return storage.getItem(key) !== null;
    } catch {
      return false;
    }
  };
  if (write()) return true;
  const cache = scopeKey(scope, "cache.");
  try {
    const doomed: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      if (name?.startsWith(cache)) doomed.push(name);
    }
    for (const name of doomed) storage.removeItem(name);
  } catch {
    // Sign-out goes on; the session itself no longer exposes the account.
  }
  return write();
}

/** Whether the account was refused and not confirmed since. An unreadable marker counts. */
export function isRefused(storage: StorageLike, scope: string): boolean {
  try {
    return storage.getItem(scopeKey(scope, "refused")) !== null;
  } catch {
    return true;
  }
}

/** Clears the refusal once the server confirms the account again. */
export function clearRefused(storage: StorageLike, scope: string): void {
  try {
    storage.removeItem(scopeKey(scope, "refused"));
  } catch {
    // The next launch shows the refusal again; Retry can clear it then.
  }
}

/** Forgets the account and all its local data. Returns false if the removal did not stick. */
export function forgetAccount(storage: StorageLike): boolean {
  try {
    storage.removeItem(ACCOUNT_KEY);
    if (storage.getItem(ACCOUNT_KEY) !== null) return false;
  } catch {
    return false;
  }
  return clearScopes(storage, null);
}
