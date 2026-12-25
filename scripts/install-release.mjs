import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import process from "node:process";
import { versionFromTag } from "./release-tag.mjs";
import { installOnTv } from "./tv.mjs";
import {
  CheckError,
  errorCode,
  failureMessage,
  ipkName,
  sha256,
} from "./webos.mjs";

export const REPOSITORY = "mohcineyahia/sofaly-webos";
export const SIGNER_WORKFLOW = `${REPOSITORY}/.github/workflows/release.yml`;

// Runs the GitHub CLI without a shell. Its output is not shown; only the exit code is used.
export function runGh(args, env = process.env) {
  return new Promise((resolve) => {
    const child = spawn("gh", args, {
      env,
      shell: false,
      stdio: "ignore",
      windowsHide: true,
    });
    child.on("error", () => resolve(-1));
    child.on("close", (code) => resolve((code ?? -1) | 0));
  });
}

// Downloads a release into a new delivery/ folder, checks its SHA-256 file and its build provenance
// attestation, then installs it on the TV with the install:tv path.
export async function installRelease({
  tag,
  cwd = process.cwd(),
  env = process.env,
  gh = runGh,
  install = installOnTv,
  report,
}) {
  const version = versionFromTag(tag);
  if (!version) {
    throw new CheckError("usage: install:release -- vX.Y.Z");
  }
  const name = ipkName(version);
  let dir;
  try {
    mkdirSync(join(cwd, "delivery"), { recursive: true });
    dir = mkdtempSync(join(cwd, "delivery", `${tag}-`));
  } catch (error) {
    throw new CheckError(
      `the delivery folder cannot be created (${errorCode(error)})`,
    );
  }
  const file = `delivery/${basename(dir)}/${name}`;

  const download = await gh(
    [
      "release",
      "download",
      tag,
      "--repo",
      REPOSITORY,
      "--dir",
      dir,
      "--pattern",
      name,
      "--pattern",
      `${name}.sha256`,
    ],
    env,
  );
  if (download !== 0) {
    throw new CheckError(
      `gh release download failed (exit code ${download}); check the tag and gh auth status`,
    );
  }
  const files = readdirSync(dir).sort();
  if (
    files.length !== 2 ||
    files[0] !== name ||
    files[1] !== `${name}.sha256`
  ) {
    throw new CheckError(`the release must hold ${name} and its SHA-256 file`);
  }
  report(`download: ok (${name})`);

  const line = readFileSync(join(dir, `${name}.sha256`), "utf8");
  const listed = /^([0-9a-f]{64}) {2}(\S+)\n?$/.exec(line);
  if (!listed || listed[2] !== name) {
    throw new CheckError("the SHA-256 file is not '<sha256>  <package>'");
  }
  const digest = listed[1];
  if (sha256(readFileSync(join(dir, name))) !== digest) {
    throw new CheckError("the package SHA-256 differs from the release");
  }
  report("sha256: ok");

  const attestation = await gh(
    [
      "attestation",
      "verify",
      join(dir, name),
      "--repo",
      REPOSITORY,
      "--signer-workflow",
      SIGNER_WORKFLOW,
      "--source-ref",
      `refs/tags/${tag}`,
      "--deny-self-hosted-runners",
    ],
    env,
  );
  if (attestation !== 0) {
    throw new CheckError(
      `the build provenance attestation was not verified (exit code ${attestation}); nothing was installed`,
    );
  }
  report("attestation: ok");

  await install({ file, digest, cwd, env, report });
}

if (import.meta.main) {
  const report = (line) => process.stdout.write(`${line}\n`);
  try {
    await installRelease({ tag: process.argv[2], report });
  } catch (error) {
    process.stderr.write(
      `install:release: failed (${failureMessage(error)})\n`,
    );
    process.exitCode = 1;
  }
}
