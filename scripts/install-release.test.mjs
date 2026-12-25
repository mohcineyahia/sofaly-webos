import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  REPOSITORY,
  SIGNER_WORKFLOW,
  installRelease,
} from "./install-release.mjs";
import { checkReleaseTag, versionFromTag } from "./release-tag.mjs";

const name = "com.mohcineyahia.sofaly_1.2.3_all.ipk";
const bytes = Buffer.from("synthetic package");
const digest = createHash("sha256").update(bytes).digest("hex");

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

// A fake gh that serves the given release files and answers the attestation check.
function setup({ files, attestation = 0, download = 0 } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "sofaly-release-"));
  roots.push(cwd);
  const calls = [];
  const installs = [];
  const lines = [];
  const gh = async (args) => {
    calls.push(args);
    if (args[0] === "release") {
      const dir = args[args.indexOf("--dir") + 1];
      for (const [file, data] of Object.entries(
        files ?? { [name]: bytes, [`${name}.sha256`]: `${digest}  ${name}\n` },
      )) {
        writeFileSync(join(dir, file), data);
      }
      return download;
    }
    return attestation;
  };
  const install = async (options) => installs.push(options);
  const run = (tag = "v1.2.3") =>
    installRelease({
      tag,
      cwd,
      env: {},
      gh,
      install,
      report: (line) => lines.push(line),
    });
  return { cwd, calls, installs, lines, run };
}

test("release tags name exactly the package.json version", () => {
  expect(versionFromTag("v1.2.3")).toBe("1.2.3");
  for (const tag of ["1.2.3", "v1.2", "v01.2.3", "v1.2.3-rc1", undefined]) {
    expect(versionFromTag(tag)).toBeUndefined();
  }
  expect(checkReleaseTag("v1.2.3", "1.2.3")).toEqual({
    version: "1.2.3",
    name,
  });
  expect(() => checkReleaseTag("v1.2.4", "1.2.3")).toThrow(/does not match/);
  expect(() => checkReleaseTag("main", "1.2.3")).toThrow(/vX\.Y\.Z/);
});

test("downloads, verifies the SHA-256 and attestation, then installs", async () => {
  const { cwd, calls, installs, lines, run } = setup();
  await run();

  expect(calls[0].slice(0, 5)).toEqual([
    "release",
    "download",
    "v1.2.3",
    "--repo",
    REPOSITORY,
  ]);
  expect(calls[1]).toEqual([
    "attestation",
    "verify",
    expect.stringContaining(name),
    "--repo",
    REPOSITORY,
    "--signer-workflow",
    SIGNER_WORKFLOW,
    "--source-ref",
    "refs/tags/v1.2.3",
    "--deny-self-hosted-runners",
  ]);
  expect(installs).toHaveLength(1);
  expect(installs[0]).toMatchObject({ digest, cwd });
  expect(installs[0].file).toMatch(
    /^delivery\/v1\.2\.3-[A-Za-z0-9]+\/com\.mohcineyahia\.sofaly_1\.2\.3_all\.ipk$/,
  );
  expect(existsSync(join(cwd, installs[0].file))).toBe(true);
  expect(lines).toEqual([
    `download: ok (${name})`,
    "sha256: ok",
    "attestation: ok",
  ]);
});

test("installs nothing when a check fails", async () => {
  const cases = [
    [{ attestation: 1 }, /attestation was not verified/],
    [{ download: 1 }, /gh release download failed/],
    [
      {
        files: {
          [name]: bytes,
          [`${name}.sha256`]: `${"0".repeat(64)}  ${name}\n`,
        },
      },
      /SHA-256 differs/,
    ],
    [
      {
        files: { [name]: bytes, [`${name}.sha256`]: `${digest}  other.ipk\n` },
      },
      /SHA-256 file is not/,
    ],
    [{ files: { [name]: bytes } }, /must hold/],
    [
      {
        files: {
          [name]: bytes,
          [`${name}.sha256`]: `${digest}  ${name}\n`,
          "extra.txt": "x",
        },
      },
      /must hold/,
    ],
  ];
  for (const [options, error] of cases) {
    const { calls, installs, run } = setup(options);
    await expect(run()).rejects.toThrow(error);
    expect(installs).toEqual([]);
    if (options.attestation === undefined) {
      expect(calls.some(([command]) => command === "attestation")).toBe(false);
    }
  }
  const { calls, run } = setup();
  await expect(run("1.2.3")).rejects.toThrow(/usage/);
  expect(calls).toEqual([]);
});
