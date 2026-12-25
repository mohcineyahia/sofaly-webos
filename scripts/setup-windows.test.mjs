import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import { URL } from "node:url";
import { expect, test } from "vitest";

const windowsTest = process.platform === "win32" ? test : test.skip;
const pin = readFileSync(new URL("../.nvmrc", import.meta.url), "utf8").trim();

function setup(fakeWinget) {
  return spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      `${fakeWinget}; . .\\scripts\\setup-windows.ps1`,
    ],
    { encoding: "utf8" },
  );
}

windowsTest("requests Git, the pinned Node version and GitHub CLI", () => {
  const result = setup(
    'function winget { "CALL: $($args -join " ")"; $global:LASTEXITCODE = 0 }',
  );
  expect(result.status).toBe(0);
  const calls = result.stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith("CALL:"));
  expect(calls).toHaveLength(3);
  expect(calls[0]).toContain("--id Git.Git --exact");
  expect(calls[1]).toContain(`--id OpenJS.NodeJS --exact`);
  expect(calls[1]).toContain(`--version ${pin}`);
  expect(calls[2]).toContain("--id GitHub.cli --exact");
});

windowsTest("stops when an installer fails", () => {
  const result = setup(
    'function winget { "CALL: $($args -join " ")"; $global:LASTEXITCODE = 1 }',
  );
  expect(result.status).not.toBe(0);
  expect(result.stdout.match(/CALL:/g)).toHaveLength(1);
  expect(result.stderr).toContain("winget failed for Git.Git");
});

windowsTest(
  "accepts existing tools only when their commands are usable and Node matches",
  () => {
    const result = setup(
      `function winget { $global:LASTEXITCODE = -1978335189 }; function git.exe { "git version synthetic"; $global:LASTEXITCODE = 0 }; function node.exe { "v${pin}"; $global:LASTEXITCODE = 0 }; function gh.exe { "gh version synthetic"; "additional details"; $global:LASTEXITCODE = 0 }`,
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("OpenJS.NodeJS is already available.");
  },
);

windowsTest("rejects a different existing Node version", () => {
  const result = setup(
    'function winget { $global:LASTEXITCODE = -1978335189 }; function git.exe { "git version synthetic"; $global:LASTEXITCODE = 0 }; function node.exe { "v0.0.0"; $global:LASTEXITCODE = 0 }',
  );
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("does not match .nvmrc");
});
