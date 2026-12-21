import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  FAKE_ACCOUNTS,
  startFakeXtream,
  type FakeXtream,
} from "../../scripts/fake-xtream.mjs";
import { maskSecrets, XtreamError } from "./errors";
import { callAction, parseServer, type Account } from "./xtream";

let fake: FakeXtream;
let account: Account;

beforeAll(async () => {
  fake = await startFakeXtream();
  account = { server: fake.origin, ...FAKE_ACCOUNTS.a };
});
afterAll(() => fake.close());
afterEach(() => {
  fake.override();
  vi.useRealTimers();
});

async function failure(promise: Promise<unknown>): Promise<XtreamError> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(XtreamError);
  return error as XtreamError;
}

function expectNoSecrets(error: XtreamError) {
  const text = `${error.message} ${error.stack ?? ""} ${String(error.cause ?? "")}`;
  for (const secret of [fake.origin, account.username, account.password]) {
    expect(text).not.toContain(secret);
  }
}

test.each([
  ["example.invalid", "http://example.invalid"],
  [" https://example.invalid:8080/ ", "https://example.invalid:8080"],
  ["http://example.invalid/sub/player_api.php", "http://example.invalid/sub"],
  ["HTTP://Example.invalid//", "http://example.invalid"],
  ["example.invalid:8080", "http://example.invalid:8080"],
  ["localhost:8787/", "http://localhost:8787"],
  ["[2001:db8::1]:8080", "http://[2001:db8::1]:8080"],
])("parseServer normalizes %j", (input, expected) => {
  expect(parseServer(input)).toBe(expected);
});

test.each([
  "",
  "ftp://example.invalid",
  "javascript:alert(1)",
  "http://user:pass@example.invalid",
  "http://example.invalid/?username=x",
  "http://example.invalid/#x",
  "http://",
  "https:/example.invalid",
  "/catalog",
  "http://\t/example.invalid",
  "https:///catalog",
  "https:example.invalid",
  "example.invalid:port",
])("parseServer rejects %j", (input) => {
  expect(parseServer(input)).toBeNull();
});

test("each catalog action reaches the fake server with the account", async () => {
  await expect(callAction(account, "get_vod_categories")).resolves.toEqual(
    expect.arrayContaining([expect.objectContaining({ category_id: "01" })]),
  );
  await expect(
    callAction(account, "get_vod_streams", { category_id: "2" }),
  ).resolves.toEqual([expect.objectContaining({ stream_id: "007" })]);
  await expect(
    callAction(account, "get_series_categories"),
  ).resolves.toHaveLength(1);
});

test("the fake server serves each synthetic account its own lists", async () => {
  const b = { server: fake.origin, ...FAKE_ACCOUNTS.b };
  const [listA, listB] = await Promise.all([
    callAction(account, "get_vod_categories"),
    callAction(b, "get_vod_categories"),
  ]);
  expect(listA).not.toEqual(listB);
});

test("wrong credentials are an explicit refusal", async () => {
  const error = await failure(
    callAction({ ...account, password: "wrong-pass" }, "get_vod_categories"),
  );
  expect(error.kind).toBe("refused");
  expectNoSecrets(error);
});

test.each([
  [401, "refused"],
  [403, "refused"],
  [404, "unavailable"],
  [500, "unavailable"],
])("HTTP %i is %s", async (status, kind) => {
  fake.override("get_vod_categories", { status, body: [] });
  const error = await failure(callAction(account, "get_vod_categories"));
  expect(error.kind).toBe(kind);
  expectNoSecrets(error);
});

test("a reply that is not JSON is invalid", async () => {
  fake.override("get_vod_categories", { raw: "<html>oops</html>" });
  const error = await failure(callAction(account, "get_vod_categories"));
  expect(error.kind).toBe("invalid");
  expect(error.message).toBe("La réponse du serveur est inutilisable.");
});

test("an unreachable server is unavailable", async () => {
  const closed = await startFakeXtream();
  await closed.close();
  const error = await failure(
    callAction({ ...account, server: closed.origin }, "get_vod_categories"),
  );
  expect(error.kind).toBe("unavailable");
  expect(error.message).not.toContain(closed.origin);
});

test("a delayed reply times out after the limit without retrying", async () => {
  fake.override("get_vod_categories", { delayMs: 500 });
  const spy = vi.fn(fetch);
  const error = await failure(
    callAction(
      account,
      "get_vod_categories",
      {},
      { timeoutMs: 50, fetch: spy },
    ),
  );
  expect(error.kind).toBe("timeout");
  expect(spy).toHaveBeenCalledTimes(1);
});

test("the default limit is 10 seconds", async () => {
  vi.useFakeTimers();
  const hang = vi.fn(
    (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        );
      }),
  );
  const pending = failure(
    callAction(account, "get_vod_categories", {}, { fetch: hang }),
  );
  await vi.advanceTimersByTimeAsync(9_999);
  expect(hang.mock.calls[0][1]?.signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect((await pending).kind).toBe("timeout");
});

test("cancellation stops a pending request", async () => {
  fake.override("get_vod_categories", { delayMs: 500 });
  const controller = new AbortController();
  const pending = failure(
    callAction(
      account,
      "get_vod_categories",
      {},
      { signal: controller.signal },
    ),
  );
  controller.abort();
  expect((await pending).kind).toBe("canceled");
});

test("a reply that arrives after cancellation is discarded", async () => {
  const controller = new AbortController();
  const late = vi.fn(async () => {
    controller.abort();
    return new Response("[]");
  });
  const error = await failure(
    callAction(
      account,
      "get_vod_categories",
      {},
      {
        signal: controller.signal,
        fetch: late,
      },
    ),
  );
  expect(error.kind).toBe("canceled");
});

test("an already canceled request is not sent", async () => {
  const spy = vi.fn(fetch);
  const error = await failure(
    callAction(
      account,
      "get_vod_categories",
      {},
      {
        signal: AbortSignal.abort(),
        fetch: spy,
      },
    ),
  );
  expect(error.kind).toBe("canceled");
  expect(spy).not.toHaveBeenCalled();
});

test("requests refuse redirects and omit ambient credentials", async () => {
  const spy = vi.fn<typeof fetch>(async () => new Response("[]"));
  await callAction(account, "get_vod_categories", {}, { fetch: spy });
  expect(spy.mock.calls[0][1]).toMatchObject({
    redirect: "error",
    credentials: "omit",
  });
});

test("maskSecrets hides raw and encoded secrets", () => {
  const secrets = ["p@ss word", "user", "http://example.invalid"];
  const text =
    "GET http://example.invalid/player_api.php?username=user&password=p%40ss+word or p%40ss%20word or p@ss word";
  const masked = maskSecrets(text, secrets);
  expect(masked).not.toMatch(/user|p@ss|p%40ss|example\.invalid/);
  expect(maskSecrets("nothing", [undefined, ""])).toBe("nothing");
});

test("action parameters cannot replace the action or the account", async () => {
  const spy = vi.fn<typeof fetch>(async () => new Response("[]"));
  await callAction(
    account,
    "get_vod_streams",
    {
      action: "get_series",
      username: "other",
      password: "other",
      category_id: "1",
    },
    { fetch: spy },
  );
  const query = new URL(String(spy.mock.calls[0][0])).searchParams;
  expect(query.get("action")).toBe("get_vod_streams");
  expect(query.get("username")).toBe(account.username);
  expect(query.get("password")).toBe(account.password);
  expect(query.get("category_id")).toBe("1");
});

test("an explicit null reply is sent as written", async () => {
  fake.override("get_vod_categories", { body: null });
  await expect(callAction(account, "get_vod_categories")).resolves.toBeNull();
});

test("a fetch that ignores the signal still settles on cancellation and timeout", async () => {
  const never = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
  const controller = new AbortController();
  const canceled = failure(
    callAction(
      account,
      "get_vod_categories",
      {},
      { signal: controller.signal, fetch: never },
    ),
  );
  controller.abort();
  expect((await canceled).kind).toBe("canceled");

  const timedOut = failure(
    callAction(
      account,
      "get_vod_categories",
      {},
      { timeoutMs: 20, fetch: never },
    ),
  );
  expect((await timedOut).kind).toBe("timeout");
});

test("a refusal status is decided without reading a stalled body", async () => {
  const stalled = vi.fn<typeof fetch>(
    async () =>
      new Response(new ReadableStream({ start() {} }), { status: 403 }),
  );
  const error = await failure(
    callAction(
      account,
      "get_vod_categories",
      {},
      { timeoutMs: 1000, fetch: stalled },
    ),
  );
  expect(error.kind).toBe("refused");
});

test("maskSecrets matches lowercase escapes and survives unpaired surrogates", () => {
  expect(maskSecrets("p=fixture%2fpass", ["fixture/pass"])).toBe("p=***");
  const odd = "a\uD800b";
  expect(() => maskSecrets("x", [odd])).not.toThrow();
  expect(maskSecrets(`raw ${odd}`, [odd])).toBe("raw ***");
});

test("errors thrown by fetch are replaced, so their details cannot leak", async () => {
  const leaky = vi.fn<typeof fetch>(async (url) => {
    throw Object.assign(new XtreamError("refused"), { cause: String(url) });
  });
  const error = await failure(
    callAction(account, "get_vod_categories", {}, { fetch: leaky }),
  );
  expect(error.kind).toBe("unavailable");
  expect(error.cause).toBeUndefined();
});

test("maskSecrets covers JSON and strict encodings and overlapping secrets", () => {
  expect(maskSecrets('{"p":"a\\"b\\\\c"}', ['a"b\\c'])).toBe('{"p":"***"}');
  expect(maskSecrets("p=it%27s%20me", ["it's me"])).toBe("p=***");
  expect(maskSecrets("x abc123456789 y", ["abc123", "123456789"])).toBe(
    "x *** y",
  );
  expect(maskSecrets("ababa", ["aba"])).toBe("***");
  expect(maskSecrets("q=fixture%20pass/word", ["fixture pass/word"])).toBe(
    "q=***",
  );
  expect(maskSecrets('{"p":"fixture\\/pass"}', ["fixture/pass"])).toBe(
    '{"p":"***"}',
  );
});

test("maskSecrets covers Unicode-escaped JSON spellings of non-ASCII secrets", () => {
  const secret = "café/ü😀";
  expect(
    maskSecrets('{"p":"caf\\u00e9\\/\\u00fc\\ud83d\\ude00"}', [secret]),
  ).toBe('{"p":"***"}');
  expect(
    maskSecrets('{"p":"caf\\u00E9/\\u00FC\\uD83D\\uDE00"}', [secret]),
  ).toBe('{"p":"***"}');
});
