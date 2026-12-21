import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  FAKE_ACCOUNTS,
  startFakeXtream,
  type FakeXtream,
} from "../../scripts/fake-xtream.mjs";
import type { Account } from "../api/xtream";
import {
  clearRefused,
  forgetAccount,
  isRefused,
  loadAccount,
  markRefused,
  replaceAccount,
  scopeKey,
  verifyAccess,
} from "./account";
import { MemoryStorage } from "./memory-storage";

let fake: FakeXtream;
let a: Account;
let b: Account;

beforeAll(async () => {
  fake = await startFakeXtream();
  a = { server: fake.origin, ...FAKE_ACCOUNTS.a };
  b = { server: fake.origin, ...FAKE_ACCOUNTS.b };
});
afterAll(() => fake.close());
afterEach(() => fake.override());

const yes = async () => true;

async function signedInAsA() {
  const storage = new MemoryStorage();
  const outcome = await replaceAccount(storage, a, { confirm: yes });
  if (outcome.status !== "switched") throw new Error(outcome.status);
  // A shared title reference (movie 15) exists in both synthetic accounts.
  storage.setItem(
    scopeKey(outcome.active.scope, "history"),
    '{"movie:15":120}',
  );
  storage.setItem(scopeKey(outcome.active.scope, "favorites"), '["movie:15"]');
  return { storage, snapshot: new Map(storage.data) };
}

test("verification needs a nonempty list and distinguishes refusal from unavailability", async () => {
  await expect(verifyAccess(a)).resolves.toEqual({ status: "confirmed" });
  await expect(verifyAccess({ ...a, password: "wrong-pass" })).resolves.toEqual(
    { status: "refused" },
  );

  fake.override("get_vod_categories", { body: [] });
  fake.override("get_series_categories", { body: [] });
  await expect(verifyAccess(a)).resolves.toEqual({ status: "unconfirmed" });

  fake.override("get_vod_categories", { raw: "not json" });
  await expect(verifyAccess(a)).resolves.toEqual({ status: "unconfirmed" });

  fake.override("get_vod_categories", { status: 503 });
  await expect(verifyAccess(a)).resolves.toEqual({ status: "unavailable" });
});

test("an empty movie list falls back to series categories", async () => {
  fake.override("get_vod_categories", { body: [] });
  await expect(verifyAccess(a)).resolves.toEqual({ status: "confirmed" });
});

test("first sign-in saves only after verification and asks no consent", async () => {
  const storage = new MemoryStorage();
  const confirm = vi.fn(yes);
  const refused = await replaceAccount(
    storage,
    { ...a, password: "wrong-pass" },
    { confirm },
  );
  expect(refused).toEqual({
    status: "not-verified",
    verification: { status: "refused" },
  });
  expect(storage.length).toBe(0);

  const outcome = await replaceAccount(storage, a, { confirm });
  expect(outcome.status).toBe("switched");
  expect(confirm).not.toHaveBeenCalled();
  expect(loadAccount(storage)?.account).toEqual(a);
});

test("a failed first save stays signed out", async () => {
  const storage = new MemoryStorage();
  storage.failWrites = true;
  await expect(replaceAccount(storage, a, { confirm: yes })).resolves.toEqual({
    status: "save-failed",
  });
  expect(loadAccount(storage)).toBeNull();
});

test.each([
  ["cancel after verifying B", "canceled"],
  ["decline the warning", "declined"],
  ["fail verification", "not-verified"],
  ["fail the save after consent", "save-failed"],
])("%s keeps A intact now and after relaunch", async (_case, expected) => {
  const { storage, snapshot } = await signedInAsA();
  const controller = new AbortController();
  let candidate = b;
  let confirm = yes;
  if (expected === "canceled") {
    confirm = async () => {
      controller.abort();
      return true;
    };
  } else if (expected === "declined") {
    confirm = async () => false;
  } else if (expected === "not-verified") {
    candidate = { ...b, password: "wrong-pass" };
  } else {
    confirm = async () => {
      storage.failWrites = true;
      return true;
    };
  }

  const outcome = await replaceAccount(storage, candidate, {
    confirm,
    signal: controller.signal,
  });
  expect(outcome.status).toBe(expected);
  expect(storage.data).toEqual(snapshot);
  storage.failWrites = false;
  expect(loadAccount(storage)?.account).toEqual(a);
  expect(storage.data).toEqual(snapshot);
});

test("a late reply to a canceled verification changes nothing", async () => {
  const { storage, snapshot } = await signedInAsA();
  fake.override("get_vod_categories", { delayMs: 100 });
  const controller = new AbortController();
  const confirm = vi.fn(yes);
  const pending = replaceAccount(storage, b, {
    confirm,
    signal: controller.signal,
  });
  controller.abort();
  await expect(pending).resolves.toEqual({ status: "canceled" });

  const fresh = new AbortController();
  const late = vi.fn(async () => {
    fresh.abort();
    return new Response(JSON.stringify([{ category_id: "1" }]));
  });
  const verify = (account: Account) =>
    verifyAccess(account, { signal: fresh.signal, fetch: late });
  await expect(
    replaceAccount(storage, b, { confirm, verify }),
  ).resolves.toEqual({ status: "canceled" });
  expect(late).toHaveBeenCalledOnce();
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(confirm).not.toHaveBeenCalled();
  expect(storage.data).toEqual(snapshot);
});

test("a confirmed replacement switches to B and drops all of A's records", async () => {
  const { storage } = await signedInAsA();
  const oldScope = loadAccount(storage)!.scope;
  const confirm = vi.fn(yes);
  const outcome = await replaceAccount(storage, b, { confirm });
  expect(confirm).toHaveBeenCalledOnce();
  if (outcome.status !== "switched") throw new Error(outcome.status);
  expect(outcome.active.scope).not.toBe(oldScope);

  const relaunched = loadAccount(storage);
  expect(relaunched).toEqual(outcome.active);
  expect([...storage.data.keys()]).toEqual(["sofaly.account"]);
});

test("launch removes leftovers of an interrupted cleanup", async () => {
  const { storage } = await signedInAsA();
  const active = loadAccount(storage)!;
  storage.setItem(scopeKey("0123456789abcdef", "history"), "{}");
  storage.setItem("sofaly.unrelated", "kept");
  expect(loadAccount(storage)).toEqual(active);
  expect([...storage.data.keys()].sort()).toEqual(
    [
      "sofaly.account",
      "sofaly.unrelated",
      scopeKey(active.scope, "favorites"),
      scopeKey(active.scope, "history"),
    ].sort(),
  );
});

test("an unreadable account record means signed out without erasing anything", () => {
  const storage = new MemoryStorage();
  storage.setItem("sofaly.account", "{broken");
  storage.setItem(scopeKey("0123456789abcdef", "history"), "{}");
  expect(loadAccount(storage)).toBeNull();
  expect(storage.length).toBe(2);
});

test("forget removes the account and its data, and reports a failed removal", async () => {
  const { storage } = await signedInAsA();
  expect(forgetAccount(storage)).toBe(true);
  expect(storage.length).toBe(0);

  const { storage: stuck, snapshot } = await signedInAsA();
  stuck.removeItem = () => {
    throw new Error("denied");
  };
  expect(forgetAccount(stuck)).toBe(false);
  expect(stuck.data).toEqual(snapshot);
});

test("the verified snapshot is saved even if the caller edits the candidate meanwhile", async () => {
  const { storage } = await signedInAsA();
  const candidate = { ...b };
  const outcome = await replaceAccount(storage, candidate, {
    confirm: async () => {
      candidate.password = "edited-after-verification";
      return true;
    },
  });
  expect(outcome.status).toBe("switched");
  expect(loadAccount(storage)?.account).toEqual(b);
});

test("forget reports leftover records and the next launch retries their removal", async () => {
  const { storage } = await signedInAsA();
  const remove = storage.removeItem.bind(storage);
  storage.removeItem = (key: string) => {
    if (key !== "sofaly.account") return;
    remove(key);
  };
  expect(forgetAccount(storage)).toBe(false);
  expect(storage.getItem("sofaly.account")).toBeNull();

  storage.removeItem = remove;
  expect(loadAccount(storage)).toBeNull();
  expect(storage.length).toBe(0);
});

test("a stale replacement cannot overwrite one that finished while it awaited consent", async () => {
  const { storage } = await signedInAsA();
  const c = { ...a, username: "synthetic-c" };
  const verify = async () => ({ status: "confirmed" as const });
  const outcome = await replaceAccount(storage, b, {
    verify,
    confirm: async () => {
      const other = await replaceAccount(storage, c, { verify, confirm: yes });
      expect(other.status).toBe("switched");
      return true;
    },
  });
  expect(outcome).toEqual({ status: "canceled" });
  expect(loadAccount(storage)?.account).toEqual(c);
});

test("a failing read during cleanup does not hide a committed replacement", async () => {
  const { storage } = await signedInAsA();
  const key = storage.key.bind(storage);
  let committed = false;
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (k: string, v: string) => {
    setItem(k, v);
    if (k === "sofaly.account") committed = true;
  };
  storage.key = (index: number) => {
    if (committed) throw new Error("storage read failed");
    return key(index);
  };
  const outcome = await replaceAccount(storage, b, { confirm: yes });
  expect(outcome.status).toBe("switched");
  storage.key = key;
  expect(loadAccount(storage)?.account).toEqual(b);
  expect([...storage.data.keys()]).toEqual(["sofaly.account"]);
});

test("a refusal marker survives a relaunch and goes with a replaced or forgotten account", async () => {
  const { storage } = await signedInAsA();
  const scope = loadAccount(storage)?.scope ?? "";
  markRefused(storage, scope);
  expect(loadAccount(storage)?.scope).toBe(scope);
  expect(isRefused(storage, scope)).toBe(true);
  clearRefused(storage, scope);
  expect(isRefused(storage, scope)).toBe(false);

  markRefused(storage, scope);
  const outcome = await replaceAccount(storage, b, { confirm: yes });
  expect(outcome.status).toBe("switched");
  expect(storage.getItem(scopeKey(scope, "refused"))).toBeNull();
  const next = loadAccount(storage)?.scope ?? "";
  expect(isRefused(storage, next)).toBe(false);

  markRefused(storage, next);
  expect(forgetAccount(storage)).toBe(true);
  expect(isRefused(storage, next)).toBe(false);
});

test("when no marker can be written, the refused account's catalog cache is dropped", async () => {
  const { storage } = await signedInAsA();
  const scope = loadAccount(storage)?.scope ?? "";
  storage.setItem(scopeKey(scope, "cache.movies.titles"), "[]");
  storage.failWrites = true;
  expect(markRefused(storage, scope)).toBe(false);
  const keys = [...storage.data.keys()];
  expect(keys.some((key) => key.startsWith(scopeKey(scope, "cache.")))).toBe(
    false,
  );
  expect(storage.getItem(scopeKey(scope, "history"))).not.toBeNull();
});
