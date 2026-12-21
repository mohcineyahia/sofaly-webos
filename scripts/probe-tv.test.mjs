import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers";
import { URL } from "node:url";
import { afterEach, expect, test } from "vitest";
import { lanAddress, probeOnTv, startCollector } from "./probe-tv.mjs";

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const report = {
  schema: 1,
  environment: { chromium: "120.0.0.0" },
  clips: [{ plays: true }, { plays: false }],
};

test("picks a private IPv4 address, or the override", () => {
  const interfaces = {
    lo: [{ family: "IPv4", internal: true, address: "127.0.0.1" }],
    wan: [{ family: "IPv4", internal: false, address: "203.0.113.5" }],
    lan: [{ family: "IPv4", internal: false, address: "192.168.50.20" }],
  };
  expect(lanAddress(interfaces, {})).toBe("192.168.50.20");
  expect(lanAddress(interfaces, { SOFALY_COLLECTOR_HOST: "10.0.0.9" })).toBe(
    "10.0.0.9",
  );
  expect(() => lanAddress({ lo: interfaces.lo }, {})).toThrow(
    /SOFALY_COLLECTOR_HOST/,
  );
});

test("the collector accepts one schema 1 report on its secret path only", async () => {
  const collector = startCollector({ host: "127.0.0.1", token: "t0k3n" });
  const url = await collector.ready;
  try {
    const base = url.replace(/\/report\/t0k3n$/, "");
    expect(
      (
        await globalThis.fetch(`${base}/report/other`, {
          method: "POST",
          body: "{}",
        })
      ).status,
    ).toBe(404);
    expect(
      (await globalThis.fetch(url, { method: "POST", body: "nope" })).status,
    ).toBe(400);
    const ok = await globalThis.fetch(url, {
      method: "POST",
      body: JSON.stringify(report),
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("access-control-allow-origin")).toBe("*");
    await expect(collector.report).resolves.toEqual(report);
  } finally {
    await collector.close();
  }
});

test("probe:tv launches the app with the collector and saves the report", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "sofaly-probe-"));
  dirs.push(outDir);
  const calls = [];
  const lines = [];
  const run = async (command, args) => {
    calls.push([command, ...args]);
    const params = args.indexOf("--params");
    if (params >= 0) {
      const { collector } = JSON.parse(args[params + 1]);
      setTimeout(
        () =>
          globalThis.fetch(collector, {
            method: "POST",
            body: JSON.stringify(report),
          }),
        10,
      );
    }
    return { code: 0, stdout: "" };
  };
  const file = await probeOnTv({
    env: {},
    run,
    report: (line) => lines.push(line),
    outDir,
    host: "127.0.0.1",
    now: () => new Date("2026-01-01T00:00:00Z"),
  });
  expect(calls[0]).toEqual([
    "ares-launch",
    "--device",
    "tv",
    "--close",
    "com.mohcineyahia.sofaly",
  ]);
  expect(calls[1].slice(0, 4)).toEqual([
    "ares-launch",
    "--device",
    "tv",
    "com.mohcineyahia.sofaly",
  ]);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(report);
  expect(lines).toContain("clips played: 1/2");
  expect(lines.join("\n")).not.toContain("127.0.0.1");
});

test("probe:tv fails cleanly when no report arrives", async () => {
  await expect(
    probeOnTv({
      env: {},
      run: async () => ({ code: 0, stdout: "" }),
      report: () => {},
      outDir: tmpdir(),
      host: "127.0.0.1",
      timeoutMs: 50,
    }),
  ).rejects.toThrow(/timeout/);
});

test("closing the collector does not wait for a stalled upload", async () => {
  const collector = startCollector({ host: "127.0.0.1", token: "t" });
  const url = new URL(await collector.ready);
  const stalled = request({
    host: url.hostname,
    port: url.port,
    path: url.pathname,
    method: "POST",
  });
  stalled.on("error", () => {});
  stalled.write("{");
  await new Promise((done) => setTimeout(done, 50));
  const started = Date.now();
  await collector.close();
  expect(Date.now() - started).toBeLessThan(3000);
});
