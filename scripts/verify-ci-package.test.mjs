import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execPath } from "node:process";
import { expect, test } from "vitest";
import { verifyBuildMark, verifyCiPackage } from "./verify-ci-package.mjs";

const name = "com.mohcineyahia.sofaly_1.2.3_all.ipk";

function temporaryProject(onTestFinished) {
  const root = mkdtempSync(join(tmpdir(), "sofaly-ci-"));
  onTestFinished(() => rmSync(root, { recursive: true }));
  writeFileSync(join(root, "package.json"), '{"version":"1.2.3"}');
  return root;
}

test("checks the rendered attempt, not a prefix or an unused asset", async () => {
  const app = new Map([
    [
      "index.html",
      Buffer.from(
        '<main><p></p></main><script defer src="./assets/entry.js"></script>',
      ),
    ],
    [
      "assets/entry.js",
      Buffer.from(
        'document.querySelector("main p").textContent = "Version 1.2.3 (CI 42.10)";',
      ),
    ],
    ["assets/old.js", Buffer.from('"CI 42.1"')],
  ]);
  await verifyBuildMark(app, "1.2.3", "CI 42.10");
  await expect(verifyBuildMark(app, "1.2.3", "CI 42.1")).rejects.toThrow(
    /does not show/,
  );
  app.delete("assets/entry.js");
  await expect(verifyBuildMark(app, "1.2.3", "CI 42.1")).rejects.toThrow(
    /classic application entry/,
  );
});

test("rejects absent, empty, invalid, misnamed and extra packages", async ({
  onTestFinished,
}) => {
  const root = temporaryProject(onTestFinished);
  mkdirSync(join(root, "ipk"));
  const verify = () => verifyCiPackage(root, "CI 42.1");
  const file = join(root, "ipk", name);
  await expect(verify()).rejects.toThrow(/exactly one/);
  writeFileSync(file, "");
  await expect(verify()).rejects.toThrow(/Empty package/);
  writeFileSync(file, "not an IPK");
  await expect(verify()).rejects.toThrow(/not an ar archive/);
  rmSync(file);
  writeFileSync(join(root, "ipk", "old.ipk"), "old");
  await expect(verify()).rejects.toThrow(/exactly one/);
  writeFileSync(file, "new");
  await expect(verify()).rejects.toThrow(/exactly one/);
});

test("CLI failures disclose neither input nor a success result", ({
  onTestFinished,
}) => {
  const cwd = temporaryProject(onTestFinished);
  const marker = "CI_E1_77";
  const env = {
    GITHUB_RUN_ID: "42",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_OUTPUT: join(cwd, "output"),
    GITHUB_STEP_SUMMARY: join(cwd, "summary"),
  };
  const script = join(import.meta.dirname, "verify-ci-package.mjs");
  const expectFailure = (reason) => {
    const { status, stdout, stderr } = spawnSync(execPath, [script], {
      cwd,
      env,
      encoding: "utf8",
    });
    expect(status).toBe(1);
    expect(stdout.length).toBe(0);
    expect(stderr.includes(marker)).toBe(false);
    expect(stderr === `verify-ci-package: failed (${reason})\n`).toBe(true);
    expect(existsSync(env.GITHUB_OUTPUT)).toBe(false);
    expect(existsSync(env.GITHUB_STEP_SUMMARY)).toBe(false);
  };

  expectFailure("Expected a package directory, not a link.");
  writeFileSync(join(cwd, "package.json"), marker);
  expectFailure("unexpected error (no code)");
});
