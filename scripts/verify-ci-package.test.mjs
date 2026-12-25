import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execPath } from "node:process";
import { gzipSync } from "node:zlib";
import { expect, test } from "vitest";
import { verifyBuildMark, verifyCiPackage } from "./verify-ci-package.mjs";
import { APP_ID } from "./webos.mjs";

const name = "com.mohcineyahia.sofaly_1.2.3_all.ipk";

function temporaryProject(onTestFinished) {
  const root = mkdtempSync(join(tmpdir(), "sofaly-ci-"));
  onTestFinished(() => rmSync(root, { recursive: true }));
  writeFileSync(join(root, "package.json"), '{"version":"1.2.3"}');
  return root;
}

function png(size) {
  const data = Buffer.alloc(24);
  Buffer.from("89504e470d0a1a0a", "hex").copy(data);
  data.write("IHDR", 12, "latin1");
  data.writeUInt32BE(size, 16);
  data.writeUInt32BE(size, 20);
  return data;
}

// The smallest app that passes checkApp and renders the CI mark.
function syntheticApp(mark) {
  const appinfo = {
    id: APP_ID,
    version: "1.2.3",
    type: "web",
    main: "index.html",
    title: "Sofaly",
    icon: "icon.png",
    largeIcon: "largeIcon.png",
    requiredACG: [],
    disableBackHistoryAPI: true,
  };
  return new Map([
    ["appinfo.json", Buffer.from(JSON.stringify(appinfo))],
    ["icon.png", png(80)],
    ["largeIcon.png", png(130)],
    [
      "index.html",
      Buffer.from(
        '<main><p></p></main><script defer src="./assets/entry.js"></script>',
      ),
    ],
    [
      "assets/entry.js",
      Buffer.from(
        `document.querySelector("main p").textContent = "Version 1.2.3 (${mark})";`,
      ),
    ],
  ]);
}

// Gzipped ustar archive of regular files, laid out like the LG CLI output.
function tar(files) {
  const blocks = [];
  for (const [path, data] of files) {
    const header = Buffer.alloc(512);
    header.write(path, 0, "utf8");
    header.write("0000644\0", 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("00000000000\0", 136);
    header.write("        ", 148);
    header.write("0", 156);
    header.write("ustar\0", 257);
    header.write("00", 263);
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

function ipk(app) {
  const control = `Package: ${APP_ID}\nVersion: 1.2.3\nArchitecture: all\n`;
  const members = [
    ["debian-binary", Buffer.from("2.0\n")],
    ["control.tar.gz", tar([["./control", Buffer.from(control)]])],
    [
      "data.tar.gz",
      tar(
        [...app].map(([path, data]) => [
          `usr/palm/applications/${APP_ID}/${path}`,
          data,
        ]),
      ),
    ],
  ];
  const parts = [Buffer.from("!<arch>\n")];
  for (const [member, data] of members) {
    const header = `${member.padEnd(16)}${"0".padEnd(12)}${"0".padEnd(6)}${"0".padEnd(6)}${"100644".padEnd(8)}${String(data.length).padEnd(10)}\`\n`;
    parts.push(
      Buffer.from(header, "latin1"),
      data,
      Buffer.alloc(data.length % 2, "\n"),
    );
  }
  return Buffer.concat(parts);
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

test("a release build shows the version alone; a CI build keeps its run reference", async ({
  onTestFinished,
}) => {
  const root = temporaryProject(onTestFinished);
  const write = (path, data) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
  };
  const pack = (app) => {
    rmSync(join(root, "dist"), { recursive: true, force: true });
    rmSync(join(root, "ipk"), { recursive: true, force: true });
    for (const [path, data] of app) write(join("dist", path), data);
    write(join("public", "icon.png"), app.get("icon.png"));
    write(join("public", "largeIcon.png"), app.get("largeIcon.png"));
    write(join("ipk", name), ipk(app));
  };
  const release = syntheticApp("");
  release.set(
    "assets/entry.js",
    Buffer.from(
      'document.querySelector("main p").textContent = "Version 1.2.3";',
    ),
  );

  pack(release);
  await expect(verifyCiPackage(root, "")).resolves.toMatchObject({ name });
  await expect(verifyCiPackage(root, "CI 42.1")).rejects.toThrow(
    /does not show/,
  );

  pack(syntheticApp("CI 42.1"));
  await expect(verifyCiPackage(root, "CI 42.1")).resolves.toMatchObject({
    name,
  });
  await expect(verifyCiPackage(root, "")).rejects.toThrow(/does not show/);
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

test("accepts a matching package and rejects a changed build file or icon", async ({
  onTestFinished,
}) => {
  const root = temporaryProject(onTestFinished);
  const write = (path, data) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
  };
  const app = syntheticApp("CI 42.1");
  for (const [path, data] of app) write(join("dist", path), data);
  write(join("public", "icon.png"), app.get("icon.png"));
  write(join("public", "largeIcon.png"), app.get("largeIcon.png"));
  const bytes = ipk(app);
  write(join("ipk", name), bytes);
  const verify = () => verifyCiPackage(root, "CI 42.1");

  await expect(verify()).resolves.toEqual({
    version: "1.2.3",
    name,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });

  write(join("dist", "assets", "entry.js"), "document.title = 'other';");
  await expect(verify()).rejects.toThrow(/differs from this build/);
  write(join("dist", "assets", "entry.js"), app.get("assets/entry.js"));

  write(join("public", "icon.png"), Buffer.concat([png(80), Buffer.from([0])]));
  await expect(verify()).rejects.toThrow(/original launcher icons/);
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
