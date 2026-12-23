import { statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test, vi } from "vitest";
import { FAKE_ACCOUNTS, startFakeXtream } from "../../scripts/fake-xtream.mjs";
import { readAgain, readHead, readIndex } from "./mkv-check";

const { signal } = new AbortController();
const SECRET = "https://host.invalid/series/user/secret/1.mkv";

afterEach(() => vi.unstubAllGlobals());

/** Smallest writer for the elements the check reads: id, 4-byte size, payload. */
function el(id: number, ...payload: (Uint8Array | number | string)[]) {
  const hex = (value: number) => {
    const text = value.toString(16);
    return Buffer.from(
      text.padStart(text.length + (text.length % 2), "0"),
      "hex",
    );
  };
  const body = Buffer.concat(
    payload.map((part) =>
      typeof part === "number"
        ? hex(part)
        : typeof part === "string"
          ? Buffer.from(part)
          : part,
    ),
  );
  const size = Buffer.alloc(4);
  size.writeUInt32BE(0x10000000 + body.length);
  return Buffer.concat([hex(id), size, body]);
}

const track = (number: number, type: number, codec: string, language: string) =>
  el(
    0xae,
    el(0xd7, number),
    el(0x83, type),
    el(0x86, codec),
    el(0x22b59c, language),
  );
const point = (trackNumber: number, cluster: number, inside?: number) =>
  el(
    0xbb,
    el(
      0xb7,
      el(0xf7, trackNumber),
      el(0xf1, cluster),
      ...(inside === undefined ? [] : [el(0xf0, inside)]),
    ),
  );
const TRACKS = el(
  0x1654ae6b,
  track(1, 1, "V_MPEG4/ISO/AVC", "und"),
  track(3, 0x11, "S_TEXT/ASS", "fre"),
);

/** The start of a file whose Segment announces `size` bytes, index included when given. */
function head(size: number, ...children: Uint8Array[]) {
  const segment = Buffer.alloc(8);
  segment.writeUInt32BE(0x18538067, 0);
  segment.writeUInt32BE(0x10000000 + size, 4);
  return Buffer.concat([el(0x1a45dfa3), segment, ...children]);
}

function answer(body: Uint8Array | string, status = 206) {
  const request = vi.fn(
    async () => new Response(new Uint8Array(Buffer.from(body)), { status }),
  );
  vi.stubGlobal("fetch", request);
  return request;
}

test("a real MKV behind a redirect: two anonymous ranged reads give codec and index", async () => {
  const fake = await startFakeXtream();
  const seen: (string | undefined)[] = [];
  const front = createServer((request, response) => {
    seen.push(request.headers.range);
    response.writeHead(302, { Location: `${fake.origin}${request.url}` }).end();
  });
  await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));
  const { port } = front.address() as AddressInfo;
  const { username, password } = FAKE_ACCOUNTS.a;
  const url = `http://127.0.0.1:${port}/movie/${username}/${password}/15.mkv`;
  try {
    const first = await readHead(url, signal);
    expect(first).toMatchObject({ stop: false });
    expect(first.line).toMatch(
      /^réponse partielle oui · redirection oui · codec FR SRT · index annoncé oui/,
    );
    const second = await readIndex(url, first.next!, signal);
    expect(second.stop).toBe(false);
    expect(second.line).toMatch(
      /^réponse partielle oui · index oui · répliques 10–100 · blocs entrelacés/,
    );
    const lines = `${first.line} ${second.line}`;
    for (const hidden of [username, password, "127.0.0.1", String(port)])
      expect(lines).not.toContain(hidden);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe("bytes=0-524287");
    const { size } = statSync("public/media/player/reference.mkv");
    expect(seen[1]?.endsWith(`-${size - 1}`)).toBe(true);
  } finally {
    front.close();
    await fake.close();
  }
});

test("the request carries no cookie, referrer or cache entry", async () => {
  const request = answer(head(100, TRACKS));
  await readHead(SECRET, signal);
  expect(request).toHaveBeenCalledExactlyOnceWith(
    SECRET,
    expect.objectContaining({
      headers: { Range: "bytes=0-524287" },
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    }),
  );
});

test.each([
  [
    "spread over the file",
    [0, 1, 2, 3].map((i) => point(3, i * 250_000_000, 100)),
    "index oui · répliques < 10 · blocs entrelacés · au plus près < 10 requêtes (< 1 % du fichier, < 10 Mo) · en 20 requêtes au plus < 1 % du fichier, < 10 Mo",
  ],
  [
    "grouped",
    [0, 1, 2, 3].map((i) => point(3, 5_000_000 + i * 10_000, 100)),
    "index oui · répliques < 10 · blocs groupés · au plus près < 10 requêtes (< 1 % du fichier, < 10 Mo) · en 20 requêtes au plus < 1 % du fichier, < 10 Mo",
  ],
  [
    "without a position inside the cluster, so whole clusters are read",
    [0, 1, 2, 3].flatMap((i) => [
      point(1, i * 250_000_000),
      ...(i % 2 ? [] : [point(3, i * 250_000_000)]),
    ]),
    "index oui · répliques < 10 · blocs entrelacés · au plus près < 10 requêtes (50–90 % du fichier, 100 Mo–1 Go) · en 20 requêtes au plus 50–90 % du fichier, 100 Mo–1 Go",
  ],
  [
    "for the video only",
    [point(1, 0), point(1, 900_000)],
    "index vidéo seule · fichier entier à lire (> 1 Go)",
  ],
])("index %s", async (_, points, expected) => {
  const cues = el(0x1c53bb6b, ...points);
  // 0x7ffffff is the largest size of the 4-byte form; use the 8-byte form for 1 GB.
  const segment = Buffer.from("1853806701000000", "hex");
  const size = Buffer.alloc(4);
  size.writeUInt32BE(1_000_000_000);
  answer(Buffer.concat([el(0x1a45dfa3), segment, size, TRACKS, cues]));
  const { line } = await readHead(SECRET, signal);
  expect(line).toBe(
    `réponse partielle oui · redirection non · codec FR ASS · index annoncé oui · ${expected}`,
  );
});

test("a file that reaches the video without announcing an index says so", async () => {
  answer(head(1000, TRACKS, el(0x1f43b675)));
  const { line, next } = await readHead(SECRET, signal);
  expect(line).toContain("codec FR ASS · index annoncé non");
  expect(next).toBeUndefined();
});

test.each([
  ["a refusal", () => answer("no", 403), "réponse partielle refusée (4xx)"],
  [
    "a server error",
    () => answer("no", 503),
    "réponse partielle refusée (5xx)",
  ],
  [
    "a whole file",
    () => answer(head(1000, TRACKS), 200),
    "réponse partielle non",
  ],
  [
    "a notice video",
    () => answer("\0\0\0\x18ftypmp42"),
    "réponse partielle oui (autre contenu)",
  ],
  [
    "no readable answer",
    () => {
      const request = vi.fn(async () => {
        throw new TypeError(`Failed to fetch ${SECRET}`);
      });
      vi.stubGlobal("fetch", request);
      return request;
    },
    "réponse partielle inconnu",
  ],
])("%s stops the test after one request", async (_, stub, expected) => {
  const request = stub();
  await expect(readAgain(SECRET, signal)).resolves.toEqual({
    line: expected,
    stop: true,
  });
  expect(request).toHaveBeenCalledOnce();
  await expect(readHead(SECRET, signal)).resolves.toMatchObject({ stop: true });
  expect(request).toHaveBeenCalledTimes(2);
});
