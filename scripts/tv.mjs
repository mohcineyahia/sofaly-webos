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
// The form printed by the pinned ares-install --list: "<app id>".
const INSTALLED_LINE = /^([A-Za-z0-9][A-Za-z0-9._+-]*)$/;
// A neutral relative path such as delivery/<run>/com.mohcineyahia.sofaly_<version>_all.ipk.
const PACKAGE_PATH =
  /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*[\\/])*([A-Za-z0-9_][A-Za-z0-9._-]*)$/;

// The pinned CLI first prints which device it targets, in green when colors are enabled.
function targetBanners(alias) {
  const banner = `[Info] Set target device : ${alias}`;
  return [banner, `\x1b[32m${banner}\x1b[39m`];
}

// Returns the app IDs listed after the optional target banner, [] when nothing follows it, or
// undefined unless every line is a distinct, well-formed entry.
function listedApps(alias, stdout, pattern) {
  const lines =
    stdout === "" ? [] : stdout.replace(/\r?\n$/, "").split(/\r?\n/);
  if (targetBanners(alias).includes(lines[0])) {
    lines.shift();
  }
  if (new Set(lines).size !== lines.length) {
    return undefined;
  }
  const apps = [];
  for (const line of lines) {
    const match = pattern.exec(line);
    if (!match || match[1] === "undefined" || match[1] === "null") {
      return undefined;
    }
    apps.push(match[1]);
  }
  return apps;
}

// Reports whether the app is running: "present", "absent", "empty" or "unknown" (state not
// established). The pinned CLI prints nothing after its banner both when nothing runs and when the
// TV answers without a list, as webOS 11 does, so an empty list settles nothing by itself.
export async function runningState(alias, run = runCli, env = process.env) {
  const { code, stdout } = await run(
    "ares-launch",
    ["--device", alias, "--running"],
    env,
  );
  const running =
    code === 0 ? listedApps(alias, stdout, RUNNING_LINE) : undefined;
  if (!running) {
    return "unknown";
  }
  if (running.length === 0) {
    return "empty";
  }
  return running.includes(APP_ID) ? "present" : "absent";
}

// Reports whether the app is installed: "yes", "no" or "unknown" (state not established). The pinned
// CLI fails unless the TV answers with a list, so an empty list means no Developer Mode app.
export async function installedState(alias, run = runCli, env = process.env) {
  const { code, stdout } = await run(
    "ares-install",
    ["--device", alias, "--list"],
    env,
  );
  const installed =
    code === 0 ? listedApps(alias, stdout, INSTALLED_LINE) : undefined;
  if (!installed) {
    return "unknown";
  }
  return installed.includes(APP_ID) ? "yes" : "no";
}

// Verifies the given package against the CI digest, then closes the app when it may be running and
// installs it.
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

// An installed app that may be running is closed too, so an empty running list never lets an
// update replace a running instance.
async function closeAndInstall(alias, copy, { env, run, report }) {
  const state = await runningState(alias, run, env);
  report(`running: ${state}`);
  if (state === "unknown") {
    throw new CheckError("the running state is unknown; nothing was installed");
  }
  let close = state === "present";
  if (state === "empty") {
    const installed = await installedState(alias, run, env);
    report(`installed: ${installed}`);
    if (installed === "unknown") {
      throw new CheckError(
        "the installed state is unknown; nothing was installed",
      );
    }
    close = installed === "yes";
  }
  if (close) {
    const { code } = await run(
      "ares-launch",
      ["--device", alias, "--close", APP_ID],
      env,
    );
    if (code !== 0) {
      throw new CheckError(
        `closing the app failed (exit code ${code}); nothing was installed`,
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
