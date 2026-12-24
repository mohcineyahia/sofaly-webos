import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Buffer } from "node:buffer";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { gzipSync } from "node:zlib";
import { afterEach, expect, test, vi } from "vitest";
import { packageApp } from "./package.mjs";
import { installOnTv } from "./tv.mjs";
import {
  APP_ID,
  checkApp,
  failureMessage,
  ICONS,
  inspectIpk,
  sha256,
} from "./webos.mjs";

const VERSION = "0.1.0";
const NAME = `${APP_ID}_${VERSION}_all.ipk`;
const DELIVERED = `delivery/1234567890-1/${NAME}`;
const MARKER = "SOFALY-SYNTHETIC-MARKER-7F3A";
const temporary = [];

afterEach(() => {
  for (const dir of temporary.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(prefix = "sofaly-test-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temporary.push(dir);
  return dir;
}

function pngHeader(size) {
  const data = Buffer.alloc(24);
  Buffer.from("89504e470d0a1a0a", "hex").copy(data);
  data.write("IHDR", 12, "latin1");
  data.writeUInt32BE(size, 16);
  data.writeUInt32BE(size, 20);
  return data;
}

function syntheticApp(id = APP_ID) {
  const appinfo = {
    id,
    version: VERSION,
    type: "web",
    main: "index.html",
    title: "Sofaly",
    icon: "icon.png",
    largeIcon: "largeIcon.png",
    requiredACG: [],
    disableBackHistoryAPI: true,
  };
  return new Map([
    ["appinfo.json", Buffer.from(`${JSON.stringify(appinfo)}\n`)],
    ["icon.png", pngHeader(80)],
    ["largeIcon.png", pngHeader(130)],
    [
      "index.html",
      Buffer.from(
        '<link rel="stylesheet" href="./assets/app.css"><script defer src="./assets/app.js"></script>',
      ),
    ],
    ["assets/app.css", Buffer.from('body{background:url("./sky.svg")}')],
    ["assets/app.js", Buffer.from("document.title='Sofaly';")],
    ["assets/sky.svg", Buffer.from("<svg/>")],
  ]);
}

function appEntries(id = APP_ID) {
  return [...syntheticApp(id)].map(([path, data]) => [
    `usr/palm/applications/${id}/${path}`,
    data,
  ]);
}

// ustar entries as written by the CLI; size, checksumOffset and magic create inconsistent headers.
function tar(files, { size, checksumOffset = 0, magic = "ustar\0" } = {}) {
  const blocks = [];
  for (const [name, data, type = "0"] of files) {
    const header = Buffer.alloc(512);
    header.write(name, 0, "utf8");
    header.write("0000644\0", 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(
      `${(size ?? data.length).toString(8).padStart(11, "0")}\0`,
      124,
    );
    header.write("00000000000\0", 136);
    header.write("        ", 148);
    header.write(type, 156);
    header.write(magic, 257);
    header.write("00", 263);
    const sum = header.reduce((total, byte) => total + byte, checksumOffset);
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

// A PAX header entry ("<length> <key>=<value>\n" records): "x" for the next entry, "g" global.
function pax(records, type = "x") {
  const body = records.map(([key, value]) => {
    const text = ` ${key}=${value}\n`;
    let length = Buffer.byteLength(text);
    while (String(length).length + Buffer.byteLength(text) !== length) {
      length = String(length).length + Buffer.byteLength(text);
    }
    return `${length}${text}`;
  });
  return ["PaxHeader", Buffer.from(body.join("")), type];
}

function ipk({ id = APP_ID, controlTar, dataTar, debianSize } = {}) {
  const control = Buffer.from(
    `Package: ${id}\nVersion: ${VERSION}\nArchitecture: all\n`,
  );
  const members = [
    ["debian-binary", Buffer.from("2.0\n"), debianSize],
    ["control.tar.gz", controlTar ?? tar([["./control", control]])],
    ["data.tar.gz", dataTar ?? tar(appEntries(id))],
  ];
  const parts = [Buffer.from("!<arch>\n")];
  for (const [name, data, size = String(data.length)] of members) {
    const header = `${name.padEnd(16)}${"0".padEnd(12)}${"0".padEnd(6)}${"0".padEnd(6)}${"100644".padEnd(8)}${size.padEnd(10)}\`\n`;
    parts.push(
      Buffer.from(header, "latin1"),
      data,
      Buffer.alloc(data.length % 2, "\n"),
    );
  }
  return Buffer.concat(parts);
}

// Places a package where the install guide extracts it and returns the relative path to pass.
function delivered(data) {
  const cwd = tempDir();
  mkdirSync(dirname(join(cwd, DELIVERED)), { recursive: true });
  writeFileSync(join(cwd, DELIVERED), data);
  return { cwd, file: DELIVERED };
}

function cli(responses = {}) {
  return vi.fn(async (command, args) => {
    const key =
      `${command} ${args.find((arg) => arg.startsWith("--") && arg !== "--device") ?? ""}`.trim();
    return responses[key] ?? { code: 0, stdout: "" };
  });
}

function steps(run) {
  return run.mock.calls.map(([command, args]) =>
    command === "ares-install" && !args[2].startsWith("--")
      ? "install"
      : args[2],
  );
}

test("a dist referencing a missing resource is rejected without repeating the reference", () => {
  const app = syntheticApp();
  expect(() => checkApp(app, VERSION)).not.toThrow();
  app.set(
    "assets/app.css",
    Buffer.from(`body{background:url("./${MARKER}/sky.svg")}`),
  );
  expect(() => checkApp(app, VERSION)).toThrow(
    /^a CSS file references a missing resource$/,
  );
});

test("the webOS icons are opaque squares at their exact sizes", () => {
  for (const [name, size] of Object.entries(ICONS)) {
    const png = readFileSync(new URL(`../public/${name}.png`, import.meta.url));
    // IHDR width, height and colour type: 2 is RGB without alpha, so the icon fills its tile.
    expect([png.readUInt32BE(16), png.readUInt32BE(20), png[25]]).toEqual([
      size,
      size,
      2,
    ]);
  }
});

test("an app that leaves Back to the webOS history API is rejected", () => {
  const app = syntheticApp();
  const appinfo = JSON.parse(app.get("appinfo.json").toString("utf8"));
  delete appinfo.disableBackHistoryAPI;
  app.set("appinfo.json", Buffer.from(JSON.stringify(appinfo)));
  expect(() => checkApp(app, VERSION)).toThrow(
    /^appinfo.json disableBackHistoryAPI must be true$/,
  );
});

test("packaging refuses a non-empty ipk/ folder and leaves it untouched", async () => {
  const root = tempDir();
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ version: VERSION }),
  );
  for (const [path, data] of syntheticApp()) {
    mkdirSync(dirname(join(root, "dist", path)), { recursive: true });
    writeFileSync(join(root, "dist", path), data);
  }
  mkdirSync(join(root, "ipk"));
  writeFileSync(join(root, "ipk", NAME), "previous output");
  const run = cli();

  await expect(packageApp({ root, run })).rejects.toThrow(/ipk\/ is not empty/);
  expect(run).not.toHaveBeenCalled();
  expect(readFileSync(join(root, "ipk", NAME), "utf8")).toBe("previous output");
});

test.each([
  ["a truncated package", ipk().subarray(0, -7), /truncated ar member/],
  [
    "a non-decimal ar member size",
    ipk({ debianSize: "0x4" }),
    /corrupt ar header/,
  ],
  [
    "a tar entry larger than its member",
    ipk({ dataTar: tar(appEntries(), { size: 1 << 20 }) }),
    /truncated tar member/,
  ],
  [
    "a truncated gzip member",
    ipk({ dataTar: tar(appEntries()).subarray(0, -8) }),
    /corrupt or truncated gzip/,
  ],
  [
    "a tar header with a wrong checksum",
    ipk({ dataTar: tar(appEntries(), { checksumOffset: 1 }) }),
    /corrupt tar header/,
  ],
  [
    "a PAX record with a wrong length",
    ipk({
      dataTar: tar([["PaxHeader", Buffer.from("99 path=x\n"), "x"]]),
    }),
    /corrupt tar header/,
  ],
  [
    "a global PAX header",
    ipk({
      dataTar: tar([
        pax([["comment", "synthetic metadata"]], "g"),
        ...appEntries(),
      ]),
    }),
    /unsupported tar entry/,
  ],
  [
    "a tar header without the POSIX ustar magic",
    ipk({ dataTar: tar(appEntries(), { magic: "ustar  " }) }),
    /unsupported tar header format/,
  ],
])("%s is rejected", (_, data, error) => {
  expect(() => inspectIpk(ipk(), VERSION)).not.toThrow();
  expect(() => inspectIpk(data, VERSION)).toThrow(error);
});

const APP_PATH = `usr/palm/applications/${APP_ID}`;

test.each([
  ["a parent component", [[`${APP_PATH}/../../outside.txt`, Buffer.from("x")]]],
  ["an absolute path", [[`/${APP_PATH}/absolute.txt`, Buffer.from("x")]]],
  ["a backslash", [[`${APP_PATH}/assets\\..\\..\\x.txt`, Buffer.from("x")]]],
  ["an empty component", [[`${APP_PATH}//empty.txt`, Buffer.from("x")]]],
  ["a dot component", [[`${APP_PATH}/./dot.txt`, Buffer.from("x")]]],
  [
    "a PAX path with a parent component",
    [
      pax([["path", `${APP_PATH}/../../outside.txt`]]),
      [`${APP_PATH}/plain.txt`, Buffer.from("x")],
    ],
  ],
  [
    "a PAX path after a canonical one hidden in another record",
    [
      pax([
        ["comment", `x\n40 path=${APP_PATH}/plain.txt`],
        ["path", `${APP_PATH}/../../outside.txt`],
      ]),
      [`${APP_PATH}/plain.txt`, Buffer.from("x")],
    ],
  ],
])("a file entry with %s is rejected", (_, extra) => {
  const data = ipk({ dataTar: tar([...appEntries(), ...extra]) });
  expect(() => inspectIpk(data, VERSION)).toThrow(
    /^the package contains a non-canonical file path$/,
  );
});

test("canonical names keep the optional ./ prefix and follow PAX paths", () => {
  const prefixed = tar(appEntries().map(([path, data]) => [`./${path}`, data]));
  expect([...inspectIpk(ipk({ dataTar: prefixed }), VERSION).keys()]).toEqual([
    ...syntheticApp().keys(),
  ]);
  const withPax = tar([
    ...appEntries(),
    pax([["path", `${APP_PATH}/assets/pax.js`]]),
    ["ustar-name.js", Buffer.from("x")],
  ]);
  const app = inspectIpk(ipk({ dataTar: withPax }), VERSION);
  expect(app.get("assets/pax.js")?.toString()).toBe("x");
});

const DIR = Buffer.alloc(0);

test("the directories written by the LG CLI and a tar root are accepted", () => {
  const directories = [
    "./",
    "usr/",
    "usr/palm/",
    "usr/palm/applications/",
    "usr/palm/packages/",
    `${APP_PATH}/`,
    `usr/palm/packages/${APP_ID}/`,
    `${APP_PATH}/assets/`,
  ].map((name) => [name, DIR, "5"]);
  const data = ipk({ dataTar: tar([...directories, ...appEntries()]) });
  expect([...inspectIpk(data, VERSION).keys()]).toEqual([
    ...syntheticApp().keys(),
  ]);
});

test.each([
  [
    "a directory with a parent component",
    [[`${APP_PATH}/../../outside/`, DIR, "5"]],
    /non-canonical file path/,
  ],
  [
    "a PAX directory path with a parent component",
    [
      pax([["path", `${APP_PATH}/../../outside/`]]),
      [`${APP_PATH}/plain/`, DIR, "5"],
    ],
    /non-canonical file path/,
  ],
  [
    "a directory outside the app",
    [["usr/share/synthetic/", DIR, "5"]],
    /directory outside the app/,
  ],
  [
    "a directory named like an app file",
    [[`${APP_PATH}/index.html/`, DIR, "5"]],
    /used as a file and as a directory/,
  ],
  [
    "a file below an app file",
    [[`${APP_PATH}/index.html/inner.txt`, Buffer.from("x")]],
    /used as a file and as a directory/,
  ],
  [
    "a PAX field that changes extraction",
    [
      pax([["linkpath", "synthetic"]]),
      [`${APP_PATH}/plain.txt`, Buffer.from("x")],
    ],
    /unsupported PAX field/,
  ],
  [
    "a PAX size that differs from the header",
    [pax([["size", "7"]]), [`${APP_PATH}/plain.txt`, Buffer.from("x")]],
    /corrupt tar header/,
  ],
  [
    "consecutive PAX headers",
    [
      pax([["path", `${APP_PATH}/first.txt`]]),
      pax([["comment", "synthetic metadata"]]),
      [`${APP_PATH}/plain.txt`, Buffer.from("x")],
    ],
    /unsupported tar entry/,
  ],
])("a package with %s is rejected", (_, extra, error) => {
  const data = ipk({ dataTar: tar([...appEntries(), ...extra]) });
  expect(() => inspectIpk(data, VERSION)).toThrow(error);
});

test("a control archive holding anything besides the control file is rejected", () => {
  const control = Buffer.from(
    `Package: ${APP_ID}\nVersion: ${VERSION}\nArchitecture: all\n`,
  );
  for (const extra of [
    ["./notes.txt", Buffer.from("synthetic")],
    ["./scripts/", DIR, "5"],
  ]) {
    const data = ipk({ controlTar: tar([["./control", control], extra]) });
    expect(() => inspectIpk(data, VERSION)).toThrow(
      /control archive must hold only the control file/,
    );
  }
});

test("the installer gets a private copy of the verified bytes, even if the delivered file changes", async () => {
  const data = ipk();
  const { cwd, file } = delivered(data);
  const tempRoot = tempDir();
  const seen = [];
  const run = vi.fn(async (command, args) => {
    if (args.includes("--running")) {
      writeFileSync(join(cwd, file), "replaced after verification");
      return { code: 0, stdout: `${APP_ID}\n` };
    }
    if (command === "ares-install") {
      seen.push({ copy: args[2], bytes: readFileSync(args[2]) });
    }
    return { code: 0, stdout: "" };
  });

  await installOnTv({
    cwd,
    file,
    digest: sha256(data),
    env: {},
    run,
    report: vi.fn(),
    tempRoot,
  });

  expect(seen).toHaveLength(1);
  expect(basename(seen[0].copy)).toBe(NAME);
  expect(dirname(dirname(seen[0].copy))).toBe(tempRoot);
  expect(seen[0].copy).not.toBe(resolve(cwd, file));
  expect(seen[0].bytes.equals(data)).toBe(true);
  expect(readdirSync(tempRoot)).toEqual([]);
});

test.each([
  [
    "an unknown running state",
    { "ares-launch --running": { code: 255, stdout: "" } },
    /running state is unknown/,
  ],
  [
    "a failed close",
    {
      "ares-launch --running": { code: 0, stdout: `${APP_ID}\n` },
      "ares-launch --close": { code: -1, stdout: "" },
    },
    /closing the app failed/,
  ],
  [
    "a failed install",
    {
      "ares-launch --running": { code: 0, stdout: "com.webos.app.home\n" },
      "ares-install": { code: 1, stdout: "" },
    },
    /ares-install failed \(exit code 1\)/,
  ],
])("the private copy is removed after %s", async (_, responses, error) => {
  const data = ipk();
  const tempRoot = tempDir();

  await expect(
    installOnTv({
      ...delivered(data),
      digest: sha256(data),
      env: {},
      run: cli(responses),
      report: vi.fn(),
      tempRoot,
    }),
  ).rejects.toThrow(error);
  expect(readdirSync(tempRoot)).toEqual([]);
});

test("no CLI call happens when the private copy cannot be created", async () => {
  const data = ipk();
  const run = cli();

  await expect(
    installOnTv({
      ...delivered(data),
      digest: sha256(data),
      env: {},
      run,
      report: vi.fn(),
      tempRoot: join(tempDir(), "missing"),
    }),
  ).rejects.toThrow(/^a private package copy cannot be created \(ENOENT\)$/);
  expect(run).not.toHaveBeenCalled();
});

test("installation requires the exact CI digest before any CLI call", async () => {
  const run = cli();
  const report = vi.fn();

  await expect(
    installOnTv({
      ...delivered(ipk()),
      digest: undefined,
      env: {},
      run,
      report,
    }),
  ).rejects.toThrow(/usage/);
  await expect(
    installOnTv({
      ...delivered(ipk()),
      digest: "0".repeat(64),
      env: {},
      run,
      report,
    }),
  ).rejects.toThrow(/differs from the CI digest/);
  expect(run).not.toHaveBeenCalled();
});

test("only a neutral relative package path is accepted", async () => {
  const data = ipk();
  const { cwd } = delivered(data);
  writeFileSync(join(cwd, NAME), data);
  const run = cli();

  for (const file of [
    join(cwd, DELIVERED),
    `../${NAME}`,
    `delivery/../${NAME}`,
    `./${NAME}`,
    `C:${NAME}`,
  ]) {
    await expect(
      installOnTv({
        file,
        cwd: join(cwd, "delivery"),
        digest: sha256(data),
        env: {},
        run,
        report: vi.fn(),
      }),
    ).rejects.toThrow(/usage/);
  }
  expect(run).not.toHaveBeenCalled();
});

test("a package with another app ID is refused even with a correct digest", async () => {
  const data = ipk({ id: "com.example.other" });
  const run = cli();

  await expect(
    installOnTv({
      ...delivered(data),
      digest: sha256(data),
      env: {},
      run,
      report: vi.fn(),
    }),
  ).rejects.toThrow(/control does not match/);
  expect(run).not.toHaveBeenCalled();
});

test("an invalid device alias is refused without falling back to a default device", async () => {
  const data = ipk();
  const run = cli();

  for (const alias of ["tv.invalid", "", "tv name"]) {
    await expect(
      installOnTv({
        ...delivered(data),
        digest: sha256(data),
        env: { SOFALY_TV_DEVICE: alias },
        run,
        report: vi.fn(),
      }),
    ).rejects.toThrow(/SOFALY_TV_DEVICE/);
  }
  expect(run).not.toHaveBeenCalled();
});

// The device banner that the pinned ares-launch prints before its answer.
const banner = (alias) => `[Info] Set target device : ${alias}\n`;

test.each([
  [
    "present",
    `${banner("living-room")}com.webos.app.home\n${APP_ID} - display 0\n`,
    ["--running", "--close", "install"],
  ],
  [
    "present",
    `\x1b[32m[Info] Set target device : living-room\x1b[39m\n${APP_ID}\n`,
    ["--running", "--close", "install"],
  ],
  [
    "absent",
    `${banner("living-room")}com.webos.app.home - display 0\ncom.webos.app.livetv\n`,
    ["--running", "install"],
  ],
  ["absent", "com.webos.app.livetv\n", ["--running", "install"]],
])(
  "running state %s (%j) is handled before installation",
  async (state, stdout, expected) => {
    const data = ipk();
    const run = cli({ "ares-launch --running": { code: 0, stdout } });
    const report = vi.fn();

    await installOnTv({
      ...delivered(data),
      digest: sha256(data),
      env: { SOFALY_TV_DEVICE: "living-room" },
      run,
      report,
    });

    for (const [, args] of run.mock.calls) {
      expect(args.slice(0, 2)).toEqual(["--device", "living-room"]);
    }
    expect(steps(run)).toEqual(expected);
    expect(report).toHaveBeenCalledWith(`running: ${state}`);
    expect(report).toHaveBeenLastCalledWith("install: ok");
  },
);

test.each([
  ["a failed query", { code: 255, stdout: banner("tv") }],
  ["a lone line break", { code: 0, stdout: "\n" }],
  [
    "a banner for another alias",
    { code: 0, stdout: `${banner("other-tv")}${APP_ID}\n` },
  ],
  [
    "a repeated banner",
    { code: 0, stdout: `${banner("tv")}${banner("tv")}${APP_ID}\n` },
  ],
  [
    "a banner after the list",
    { code: 0, stdout: `com.webos.app.home\n${banner("tv")}` },
  ],
  [
    "a repeated line",
    { code: 0, stdout: `${banner("tv")}${APP_ID}\n${APP_ID}\n` },
  ],
  ["an empty line", { code: 0, stdout: `${banner("tv")}${APP_ID}\n\n` }],
  ["an app without ID", { code: 0, stdout: `${banner("tv")}undefined\n` }],
  [
    "an unexpected line",
    { code: 0, stdout: `${banner("tv")}${APP_ID} (paused)\n` },
  ],
])(
  "%s from --running gives an unknown state and stops before installation",
  async (_, running) => {
    const data = ipk();
    const run = cli({ "ares-launch --running": running });
    const report = vi.fn();

    await expect(
      installOnTv({
        ...delivered(data),
        digest: sha256(data),
        env: {},
        run,
        report,
      }),
    ).rejects.toThrow(/running state is unknown/);
    expect(steps(run)).toEqual(["--running"]);
    expect(report).toHaveBeenLastCalledWith("running: unknown");
  },
);

test.each([
  [
    "running",
    { "ares-launch --running": { code: 0, stdout: `${APP_ID}\n` } },
    ["--running", "--close"],
  ],
  [
    "installed",
    {
      "ares-launch --running": { code: 0, stdout: banner("tv") },
      "ares-install --list": { code: 0, stdout: `${APP_ID}\n` },
    },
    ["--running", "--list", "--close"],
  ],
])(
  "a failed close of the %s app stops before installation",
  async (_, responses, expected) => {
    const data = ipk();
    const run = cli({
      ...responses,
      "ares-launch --close": { code: -1, stdout: "" },
    });

    await expect(
      installOnTv({
        ...delivered(data),
        digest: sha256(data),
        env: {},
        run,
        report: vi.fn(),
      }),
    ).rejects.toThrow(/closing the app failed \(exit code -1\)/);
    expect(steps(run)).toEqual(expected);
  },
);

// webOS 11 answers --running without a list, so the CLI prints its banner alone or nothing.
test.each([
  [
    "",
    `${banner("tv")}${APP_ID}\n`,
    "yes",
    ["--running", "--list", "--close", "install"],
  ],
  [
    banner("tv"),
    `com.example.synthetic\n${APP_ID}\n`,
    "yes",
    ["--running", "--list", "--close", "install"],
  ],
  [banner("tv"), banner("tv"), "no", ["--running", "--list", "install"]],
  ["", "com.example.synthetic\n", "no", ["--running", "--list", "install"]],
])(
  "an empty running list (%j) is settled by the installed list (%j)",
  async (running, list, installed, expected) => {
    const data = ipk();
    const run = cli({
      "ares-launch --running": { code: 0, stdout: running },
      "ares-install --list": { code: 0, stdout: list },
    });
    const report = vi.fn();

    await installOnTv({
      ...delivered(data),
      digest: sha256(data),
      env: {},
      run,
      report,
    });

    for (const [, args] of run.mock.calls) {
      expect(args.slice(0, 2)).toEqual(["--device", "tv"]);
    }
    expect(steps(run)).toEqual(expected);
    expect(report.mock.calls.map(([line]) => line)).toEqual([
      `verify: ok (${NAME})`,
      "running: empty",
      `installed: ${installed}`,
      ...(installed === "yes" ? ["close: ok"] : []),
      "install: ok",
    ]);
  },
);

test.each([
  ["a failed query", { code: 255, stdout: banner("tv") }],
  ["an empty line", { code: 0, stdout: `${banner("tv")}\n` }],
  ["a repeated line", { code: 0, stdout: `${APP_ID}\n${APP_ID}\n` }],
  ["an app without ID", { code: 0, stdout: "undefined\n" }],
  ["a banner for another alias", { code: 0, stdout: banner("other-tv") }],
  ["a running-list line", { code: 0, stdout: `${APP_ID} - display 0\n` }],
])(
  "%s from --list gives an unknown installed state and stops before installation",
  async (_, list) => {
    const data = ipk();
    const run = cli({
      "ares-launch --running": { code: 0, stdout: banner("tv") },
      "ares-install --list": list,
    });
    const report = vi.fn();

    await expect(
      installOnTv({
        ...delivered(data),
        digest: sha256(data),
        env: {},
        run,
        report,
      }),
    ).rejects.toThrow(/installed state is unknown/);
    expect(steps(run)).toEqual(["--running", "--list"]);
    expect(report).toHaveBeenLastCalledWith("installed: unknown");
  },
);

test("failure messages never repeat local paths or arguments", async () => {
  const cwd = tempDir(`${MARKER}-`);
  const tv = fileURLToPath(new URL("./tv.mjs", import.meta.url));
  const digest = "0".repeat(64);
  const env = { ...process.env, SOFALY_TV_DEVICE: "tv" };
  const outputs = [
    [join(cwd, NAME), digest],
    [`${MARKER}/${NAME}`, digest],
    [`${MARKER}.ipk`, digest],
  ].map((args) =>
    spawnSync(process.execPath, [tv, "install", ...args], {
      cwd,
      env,
      encoding: "utf8",
    }),
  );
  outputs.push(
    spawnSync(process.execPath, [tv, MARKER], { cwd, env, encoding: "utf8" }),
  );

  for (const { status, stdout, stderr } of outputs) {
    expect(status).toBe(1);
    expect(stdout + stderr).not.toContain(MARKER);
  }
  expect(outputs.map(({ stderr }) => stderr.trim())).toEqual([
    expect.stringMatching(/^install: failed \(usage/),
    "install: failed (the package file cannot be read (ENOENT))",
    expect.stringMatching(/^install: failed \(the package name is not/),
    expect.stringMatching(/^tv: failed \(usage/),
  ]);

  const error = await packageApp({ root: cwd, run: cli() }).catch((e) => e);
  expect(error.message).toContain(MARKER);
  expect(failureMessage(error)).toBe("unexpected error (ENOENT)");
});
