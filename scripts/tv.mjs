import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import {
  APP_ID,
  CheckError,
  deviceAlias,
  errorCode,
  failureMessage,
  inspectIpk,
  runCli,
  sha256,
  versionFromIpkName,
} from "./webos.mjs";

// The forms printed by the pinned ares-launch --running: "<app id>" or "<app id> - display <n>".
const RUNNING_LINE = /^([A-Za-z0-9][A-Za-z0-9._+-]*)(?: - display \d+)?$/;
// A neutral relative path such as delivery/<run>/com.mohcineyahia.sofaly_<version>_all.ipk.
const PACKAGE_PATH =
  /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*[\\/])*([A-Za-z0-9_][A-Za-z0-9._-]*)$/;

// The pinned CLI first prints which device it targets, in green when colors are enabled.
function targetBanners(alias) {
  const banner = `[Info] Set target device : ${alias}`;
  return [banner, `\x1b[32m${banner}\x1b[39m`];
}

// Reports whether the app is running: "present", "absent" or "unknown" (state not established).
// The pinned CLI prints nothing after its banner both when nothing runs and when the TV answer
// cannot be read, so absence needs a non-empty list made only of distinct, well-formed lines.
export async function runningState(alias, run = runCli, env = process.env) {
  const { code, stdout } = await run(
    "ares-launch",
    ["--device", alias, "--running"],
    env,
  );
  if (code !== 0) {
    return "unknown";
  }
  const lines = stdout.replace(/\r?\n$/, "").split(/\r?\n/);
  if (targetBanners(alias).includes(lines[0])) {
    lines.shift();
  }
  if (lines.length === 0 || new Set(lines).size !== lines.length) {
    return "unknown";
  }
  const running = [];
  for (const line of lines) {
    const match = RUNNING_LINE.exec(line);
    if (!match || match[1] === "undefined" || match[1] === "null") {
      return "unknown";
    }
    running.push(match[1]);
  }
  return running.includes(APP_ID) ? "present" : "absent";
}

// Verifies the given package against the CI digest, then closes any running instance and installs it.
// The CLI installs a private copy written from the verified bytes, so later changes to the delivered
// file cannot reach the TV; the copy is removed once the CLI calls end, whatever their outcome.
export async function installOnTv({
  file,
  digest,
  cwd = process.cwd(),
  env = process.env,
  run = runCli,
  report,
  tempRoot = tmpdir(),
}) {
  const alias = deviceAlias(env);
  const path = PACKAGE_PATH.exec(file ?? "");
  if (!path || !/^[0-9a-f]{64}$/i.test(digest ?? "")) {
    throw new CheckError(
      "usage: install:tv -- <relative/path/to/package.ipk> <sha256 from the CI run>",
    );
  }
  const name = path[1];
  const version = versionFromIpkName(name);
  if (!version) {
    throw new CheckError(
      "the package name is not com.mohcineyahia.sofaly_<version>_all.ipk",
    );
  }
  const absolute = resolve(cwd, file);
  let data;
  try {
    data = readFileSync(absolute);
  } catch (error) {
    throw new CheckError(
      `the package file cannot be read (${errorCode(error)})`,
    );
  }
  if (sha256(data) !== digest.toLowerCase()) {
    throw new CheckError("the package SHA-256 differs from the CI digest");
  }
  inspectIpk(data, version);
  report(`verify: ok (${name})`);

  let snapshot;
  try {
    snapshot = mkdtempSync(join(tempRoot, "sofaly-install-"));
  } catch (error) {
    throw new CheckError(
      `a private package copy cannot be created (${errorCode(error)})`,
    );
  }
  try {
    const copy = join(snapshot, name);
    writeFileSync(copy, data, { flag: "wx", mode: 0o600 });
    await closeAndInstall(alias, copy, { env, run, report });
  } finally {
    rmSync(snapshot, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function closeAndInstall(alias, copy, { env, run, report }) {
  const state = await runningState(alias, run, env);
  report(`running: ${state}`);
  if (state === "unknown") {
    throw new CheckError("the running state is unknown; nothing was installed");
  }
  if (state === "present") {
    const { code } = await run(
      "ares-launch",
      ["--device", alias, "--close", APP_ID],
      env,
    );
    if (code !== 0) {
      throw new CheckError(
        `closing the running instance failed (exit code ${code}); nothing was installed`,
      );
    }
    report("close: ok");
  }
  const { code } = await run("ares-install", ["--device", alias, copy], env);
  if (code !== 0) {
    throw new CheckError(`ares-install failed (exit code ${code})`);
  }
  report("install: ok");
}

export async function launchOnTv({ env = process.env, run = runCli, report }) {
  const alias = deviceAlias(env);
  const { code } = await run("ares-launch", ["--device", alias, APP_ID], env);
  if (code !== 0) {
    throw new CheckError(`ares-launch failed (exit code ${code})`);
  }
  report("launch: ok");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, file, digest] = process.argv.slice(2);
  const label = action === "install" || action === "launch" ? action : "tv";
  const report = (line) => process.stdout.write(`${line}\n`);
  try {
    if (action === "install") {
      await installOnTv({ file, digest, report });
    } else if (action === "launch") {
      await launchOnTv({ report });
    } else {
      throw new CheckError(
        "usage: tv.mjs install <relative/path/to/package.ipk> <sha256> | tv.mjs launch",
      );
    }
  } catch (error) {
    process.stderr.write(`${label}: failed (${failureMessage(error)})\n`);
    process.exitCode = 1;
  }
}
