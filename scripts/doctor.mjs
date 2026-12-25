import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL, URL } from "node:url";
import { deviceAlias } from "./webos.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);

function commandOk(command, args) {
  const result = spawnSync(command, args, {
    stdio: "ignore",
    timeout: 15000,
    windowsHide: true,
  });
  return !result.error && result.status === 0;
}

function localCli() {
  try {
    const manifest = require.resolve("@webos-tools/cli/package.json");
    const actual = JSON.parse(readFileSync(manifest, "utf8"));
    const expected = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    );
    const executable = join(dirname(manifest), "bin", "ares-device.js");
    if (
      actual.version !== expected.devDependencies["@webos-tools/cli"] ||
      !existsSync(executable)
    ) {
      return undefined;
    }
    return executable;
  } catch {
    return undefined;
  }
}

export function doctor({
  args = [],
  env = process.env,
  nodeVersion = process.versions.node,
  platform = process.platform,
  run = commandOk,
  cli = localCli,
  report = (line) => process.stdout.write(`${line}\n`),
} = {}) {
  if (args.some((arg) => arg !== "--tv") || args.length > 1) {
    report("usage: npm run doctor -- [--tv]");
    return false;
  }

  let pinsMatch;
  try {
    const pin = readFileSync(join(root, ".nvmrc"), "utf8").trim();
    const manifest = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    );
    pinsMatch = pin === nodeVersion && pin === manifest.engines.node;
  } catch {
    pinsMatch = false;
  }
  const windows = platform === "win32";
  const checks = [
    ["Node.js pin", pinsMatch],
    [
      "npm",
      windows
        ? run("cmd.exe", ["/d", "/s", "/c", "npm --version"])
        : run("npm", ["--version"]),
    ],
    ["Git", run(windows ? "git.exe" : "git", ["--version"])],
    ["GitHub CLI", run(windows ? "gh.exe" : "gh", ["--version"])],
  ];
  const executable = cli();
  checks.push(["local webOS CLI", Boolean(executable)]);
  if (args.includes("--tv")) {
    let tvOk;
    try {
      const alias = deviceAlias(env);
      tvOk =
        Boolean(executable) &&
        run(process.execPath, [executable, "--system-info", "--device", alias]);
    } catch {
      tvOk = false;
    }
    checks.push(["TV connection", tvOk]);
  }
  for (const [label, passed] of checks) {
    report(`${label}: ${passed ? "ok" : "failed"}`);
  }
  return checks.every(([, passed]) => passed);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!doctor({ args: process.argv.slice(2) })) {
    process.exitCode = 1;
  }
}
