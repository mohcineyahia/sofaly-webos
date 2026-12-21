import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { pathToFileURL } from "node:url";
import {
  APP_ID,
  CheckError,
  deviceAlias,
  failureMessage,
  runCli,
} from "./webos.mjs";

const MAX_BYTES = 1_000_000;
const PRIVATE_IPV4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

// Picks this computer's private LAN address. The address is used at run time only: it is never
// printed, logged or written to a file.
export function lanAddress(
  interfaces = networkInterfaces(),
  env = process.env,
) {
  if (env.SOFALY_COLLECTOR_HOST) {
    return env.SOFALY_COLLECTOR_HOST;
  }
  for (const list of Object.values(interfaces)) {
    for (const entry of list ?? []) {
      if (
        entry.family === "IPv4" &&
        !entry.internal &&
        PRIVATE_IPV4.test(entry.address)
      ) {
        return entry.address;
      }
    }
  }
  throw new CheckError(
    "no private LAN address found; set SOFALY_COLLECTOR_HOST to this computer's LAN address",
  );
}

// Starts a one-shot HTTP collector. Only a POST to the secret path is accepted; the report must be
// JSON with schema 1. Resolves `report` with the parsed report and closes after the first one.
export function startCollector({
  host,
  port = 0,
  token = randomBytes(16).toString("hex"),
}) {
  let settle;
  const report = new Promise((resolve, reject) => {
    settle = { resolve, reject };
  });
  const path = `/report/${token}`;
  const server = createServer((request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    if (request.method === "OPTIONS") {
      response
        .writeHead(204, { "Access-Control-Allow-Headers": "Content-Type" })
        .end();
      return;
    }
    if (request.method !== "POST" || request.url !== path) {
      response.writeHead(404).end();
      return;
    }
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        response.writeHead(413).end();
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (size > MAX_BYTES) return;
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        parsed = undefined;
      }
      if (!parsed || parsed.schema !== 1) {
        response.writeHead(400).end();
        return;
      }
      response.writeHead(200).end("ok");
      settle.resolve(parsed);
    });
  });
  const ready = new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const { port: actual } = server.address();
      resolve(`http://${host}:${actual}${path}`);
    });
  });
  // Lets a finished response flush, then drops any connection still open so the command exits.
  const close = () =>
    new Promise((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections();
      setTimeout(() => server.closeAllConnections(), 1000).unref();
    });
  return { ready, report, close, fail: (error) => settle.reject(error) };
}

export function summaryLines(report) {
  const clips = Array.isArray(report.clips) ? report.clips : [];
  const played = clips.filter((clip) => clip.plays).length;
  return [
    `chromium: ${report.environment?.chromium ?? "unknown"}`,
    `webos: ${report.environment?.webos ?? "unknown"}`,
    `clips played: ${played}/${clips.length}`,
  ];
}

export async function probeOnTv({
  env = process.env,
  run = runCli,
  report: print,
  outDir = "probe-results",
  timeoutMs = 300_000,
  host = lanAddress(undefined, env),
  now = () => new Date(),
}) {
  const alias = deviceAlias(env);
  const collector = startCollector({ host });
  try {
    const url = await collector.ready;
    print("collector: listening");
    // Closing first makes the app start fresh. Its exit code is not checked: the CLI may fail when the
    // app is not running, and an app that keeps running still picks up the new collector, because
    // the probe reads its launch parameters when a run ends.
    await run("ares-launch", ["--device", alias, "--close", APP_ID], env);
    const { code } = await run(
      "ares-launch",
      [
        "--device",
        alias,
        APP_ID,
        "--params",
        JSON.stringify({ collector: url }),
      ],
      env,
    );
    if (code !== 0) {
      throw new CheckError(`ares-launch failed (exit code ${code})`);
    }
    print("launch: ok, waiting for the report (up to 5 minutes)");
    const timer = setTimeout(
      () =>
        collector.fail(new CheckError("no report received before the timeout")),
      timeoutMs,
    );
    let result;
    try {
      result = await collector.report;
    } finally {
      clearTimeout(timer);
    }
    mkdirSync(outDir, { recursive: true });
    const file = join(
      outDir,
      `probe-${now().toISOString().replace(/[:.]/g, "-")}.json`,
    );
    writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
    print(`report: saved to ${file}`);
    for (const line of summaryLines(result)) print(line);
    return file;
  } finally {
    await collector.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const print = (line) => process.stdout.write(`${line}\n`);
  try {
    await probeOnTv({ report: print });
  } catch (error) {
    process.stderr.write(`probe: failed (${failureMessage(error)})\n`);
    process.exitCode = 1;
  }
}
