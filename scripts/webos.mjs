import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix } from "node:path";
import process from "node:process";
import { gunzipSync } from "node:zlib";

export const APP_ID = "com.mohcineyahia.sofaly";
export const APP_TITLE = "Sofaly";
export const ICONS = { icon: 80, largeIcon: 130 };

const VERSION = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const IPK_NAME = /^com\.mohcineyahia\.sofaly_(\d+\.\d+\.\d+)_all\.ipk$/;
const ALIAS = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const APP_DIR = `usr/palm/applications/${APP_ID}/`;
const PACKAGE_INFO = `usr/palm/packages/${APP_ID}/packageinfo.json`;
const CLI_COMMANDS = new Set(["ares-package", "ares-install", "ares-launch"]);

// A diagnostic written by these scripts; its message never contains local paths or raw tool output.
export class CheckError extends Error {}

export function errorCode(error) {
  const code = error?.code;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{1,31}$/.test(code)
    ? code
    : "no code";
}

// Other errors (file system, zlib, Node) may quote paths or arguments, so only their code is shown.
export function failureMessage(error) {
  return error instanceof CheckError
    ? error.message
    : `unexpected error (${errorCode(error)})`;
}

export function isWebosVersion(version) {
  return typeof version === "string" && VERSION.test(version);
}

export function ipkName(version) {
  if (!isWebosVersion(version)) {
    throw new CheckError(
      "version must be three integers of 1-9 digits without leading zeros",
    );
  }
  return `${APP_ID}_${version}_all.ipk`;
}

export function versionFromIpkName(name) {
  const match = IPK_NAME.exec(name);
  return match && isWebosVersion(match[1]) ? match[1] : undefined;
}

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function deviceAlias(env) {
  const alias =
    env.SOFALY_TV_DEVICE === undefined ? "tv" : env.SOFALY_TV_DEVICE;
  if (!ALIAS.test(alias)) {
    throw new CheckError(
      "SOFALY_TV_DEVICE must be a registered device name (letters, digits, - or _)",
    );
  }
  return alias;
}

export function readTree(root) {
  const files = new Map();
  const walk = (relative) => {
    for (const entry of readdirSync(join(root, relative), {
      withFileTypes: true,
    })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.isFile()) {
        files.set(path, readFileSync(join(root, path)));
      } else {
        throw new CheckError("the app contains an unsupported file type");
      }
    }
  };
  walk("");
  return files;
}

function pngSize(data) {
  const signature = "89504e470d0a1a0a";
  if (data.length < 24 || data.subarray(0, 8).toString("hex") !== signature) {
    return undefined;
  }
  if (data.subarray(12, 16).toString("latin1") !== "IHDR") {
    return undefined;
  }
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

function references(path, text) {
  const pattern = path.endsWith(".css")
    ? /url\(\s*["']?([^"')]+)["']?\s*\)/g
    : /\s(?:src|href)\s*=\s*["']([^"']*)["']/g;
  return [...text.matchAll(pattern)].map((match) => match[1].trim());
}

// Names the kind of file only: paths and references come from the checked input.
function fileKind(path) {
  return path.endsWith(".css") ? "a CSS file" : "an HTML file";
}

function checkReference(files, from, reference) {
  if (
    reference === "" ||
    reference.startsWith("data:") ||
    reference.startsWith("#")
  ) {
    return;
  }
  if (/^([a-z][a-z0-9+.-]*:|[/\\])/i.test(reference)) {
    throw new CheckError(`${fileKind(from)} has a non-relative reference`);
  }
  const target = posix.normalize(
    posix.join(posix.dirname(from), reference.split(/[?#]/)[0]),
  );
  if (target.startsWith("../") || !files.has(target)) {
    throw new CheckError(`${fileKind(from)} references a missing resource`);
  }
}

// Validates an application tree held in memory: dist/ or the app directory of an .ipk.
export function checkApp(files, expectedVersion) {
  for (const path of files.keys()) {
    if (!/^[\x21-\x7e]+$/.test(path)) {
      throw new CheckError("file names must be printable ASCII without spaces");
    }
    if (path.endsWith(".map") || path.endsWith(".ts")) {
      throw new CheckError("the app contains a source file (.map or .ts)");
    }
  }
  const raw = files.get("appinfo.json");
  if (!raw) {
    throw new CheckError("appinfo.json is missing");
  }
  if (raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    throw new CheckError("appinfo.json must not start with a byte order mark");
  }
  let appinfo;
  try {
    appinfo = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new CheckError("appinfo.json is not valid JSON");
  }
  const expected = {
    id: APP_ID,
    title: APP_TITLE,
    type: "web",
    main: "index.html",
    // The app closes its own layers with Back; see vite.config.ts.
    disableBackHistoryAPI: true,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (appinfo[key] !== value) {
      throw new CheckError(`appinfo.json ${key} must be ${value}`);
    }
  }
  if (!isWebosVersion(appinfo.version) || appinfo.version !== expectedVersion) {
    throw new CheckError(
      "appinfo.json version does not match the expected version",
    );
  }
  if (!Array.isArray(appinfo.requiredACG) || appinfo.requiredACG.length !== 0) {
    throw new CheckError("appinfo.json requiredACG must be an empty array");
  }
  for (const [key, size] of Object.entries(ICONS)) {
    const icon =
      typeof appinfo[key] === "string" ? files.get(appinfo[key]) : undefined;
    const actual = icon && pngSize(icon);
    if (!actual || actual.width !== size || actual.height !== size) {
      throw new CheckError(
        `appinfo.json ${key} must be a ${size}x${size} PNG in the app`,
      );
    }
  }
  if (!files.has("index.html")) {
    throw new CheckError("index.html is missing");
  }
  for (const [path, data] of files) {
    if (path.endsWith(".html") || path.endsWith(".css")) {
      for (const reference of references(path, data.toString("utf8"))) {
        checkReference(files, path, reference);
      }
    }
  }
  return appinfo;
}

function readAr(data) {
  if (data.subarray(0, 8).toString("latin1") !== "!<arch>\n") {
    throw new CheckError("the package is not an ar archive");
  }
  const members = [];
  let offset = 8;
  while (offset < data.length) {
    const header = data.subarray(offset, offset + 60);
    if (
      header.length < 60 ||
      header.subarray(58, 60).toString("latin1") !== "`\n"
    ) {
      throw new CheckError("the package has a corrupt ar header");
    }
    const name = header
      .subarray(0, 16)
      .toString("latin1")
      .trim()
      .replace(/\/$/, "");
    const size = header.subarray(48, 58).toString("latin1").trimEnd();
    if (!/^\d{1,10}$/.test(size)) {
      throw new CheckError("the package has a corrupt ar header");
    }
    const length = Number(size);
    const start = offset + 60;
    const end = start + length + (length % 2);
    if (end > data.length) {
      throw new CheckError("the package has a truncated ar member");
    }
    members.push({ name, data: data.subarray(start, start + length) });
    offset = end;
  }
  return members;
}

function tarField(block, start, length) {
  return block
    .subarray(start, start + length)
    .toString("utf8")
    .replace(/\0[\s\S]*$/, "");
}

function tarNumber(block, start, length) {
  const value = tarField(block, start, length).trim();
  if (!/^[0-7]{1,11}$/.test(value)) {
    throw new CheckError("the package has a corrupt tar header");
  }
  return parseInt(value, 8);
}

// PAX fields that only name the entry or describe metadata; any other field could change how a tar
// reader extracts the entry (links, sparse data, character sets, attributes), so it is refused.
const PAX_FIELDS = new Set([
  "path",
  "size",
  "mtime",
  "atime",
  "ctime",
  "uid",
  "gid",
  "uname",
  "gname",
  "comment",
]);

// Reads a PAX extended header record by record ("<length> <key>=<value>\n").
function paxFields(body) {
  const fields = new Map();
  let offset = 0;
  while (offset < body.length) {
    const space = body.indexOf(0x20, offset);
    const digits = space > offset ? body.subarray(offset, space) : "";
    const end = /^[1-9]\d{0,8}$/.test(digits.toString("latin1"))
      ? offset + Number(digits.toString("latin1"))
      : -1;
    if (end <= space + 1 || end > body.length || body[end - 1] !== 0x0a) {
      throw new CheckError("the package has a corrupt tar header");
    }
    const record = body.subarray(space + 1, end - 1).toString("utf8");
    const equals = record.indexOf("=");
    if (equals <= 0) {
      throw new CheckError("the package has a corrupt tar header");
    }
    if (!PAX_FIELDS.has(record.slice(0, equals))) {
      throw new CheckError("the package has an unsupported PAX field");
    }
    fields.set(record.slice(0, equals), record.slice(equals + 1));
    offset = end;
  }
  return fields;
}

// Accepts a relative path whose components are neither empty, "." nor "..", after the optional
// "./" prefix of tar archives; absolute paths and backslashes are rejected. A directory may end
// with "/", and the archive root ("." or "./") is returned as "".
function canonicalPath(name, directory = false) {
  if (directory && (name === "." || name === "./")) {
    return "";
  }
  let path = name.startsWith("./") ? name.slice(2) : name;
  if (directory && path.endsWith("/")) {
    path = path.slice(0, -1);
  }
  if (
    /[\\\0]/.test(path) ||
    path.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    throw new CheckError("the package contains a non-canonical file path");
  }
  return path;
}

// Reads a gzipped tar of regular files and directories only, with canonical paths, no duplicate
// file and no path used both as a file and as a directory.
function readTar(gzipped) {
  let data;
  try {
    data = gunzipSync(gzipped);
  } catch {
    throw new CheckError("the package has a corrupt or truncated gzip member");
  }
  const files = new Map();
  const directories = new Set();
  let offset = 0;
  let pax;
  for (;;) {
    if (offset + 512 > data.length) {
      throw new CheckError("the package has a truncated tar member");
    }
    const block = data.subarray(offset, offset + 512);
    if (block.every((byte) => byte === 0)) {
      break;
    }
    const checksum = block.reduce(
      (total, byte, index) => total + (index >= 148 && index < 156 ? 32 : byte),
      0,
    );
    if (tarNumber(block, 148, 8) !== checksum) {
      throw new CheckError("the package has a corrupt tar header");
    }
    // Only POSIX ustar headers use the prefix field read below, as tar readers do.
    if (block.subarray(257, 263).toString("latin1") !== "ustar\0") {
      throw new CheckError("the package has an unsupported tar header format");
    }
    const size = tarNumber(block, 124, 12);
    if (pax?.has("size") && pax.get("size") !== String(size)) {
      throw new CheckError("the package has a corrupt tar header");
    }
    const start = offset + 512;
    const next = start + Math.ceil(size / 512) * 512;
    if (next > data.length) {
      throw new CheckError("the package has a truncated tar member");
    }
    const type = String.fromCharCode(block[156] || 48);
    const prefix = tarField(block, 345, 155);
    const name =
      pax?.get("path") ??
      (prefix
        ? `${prefix}/${tarField(block, 0, 100)}`
        : tarField(block, 0, 100));
    const body = data.subarray(start, start + size);
    // A PAX header applies to the next entry only; readers differ on consecutive ones.
    if (type === "x" && pax) {
      throw new CheckError("the package contains an unsupported tar entry");
    }
    pax = undefined;
    if (type === "x") {
      pax = paxFields(body);
    } else if (type === "0") {
      const path = canonicalPath(name);
      if (files.has(path)) {
        throw new CheckError("the package contains a duplicate file");
      }
      files.set(path, body);
    } else if (type === "5") {
      const path = canonicalPath(name, true);
      if (path) {
        directories.add(path);
      }
    } else {
      throw new CheckError("the package contains an unsupported tar entry");
    }
    offset = next;
  }
  for (const path of [...files.keys(), ...directories]) {
    const parents = path.split("/").slice(0, -1);
    if (
      (directories.has(path) && files.has(path)) ||
      parents.some((_, index) =>
        files.has(parents.slice(0, index + 1).join("/")),
      )
    ) {
      throw new CheckError(
        "the package contains a path used as a file and as a directory",
      );
    }
  }
  return { files, directories };
}

// Directories the pinned CLI writes above the app and package directories.
const ANCESTORS = new Set([
  "usr",
  "usr/palm",
  "usr/palm/applications",
  "usr/palm/packages",
]);
const PACKAGE_DIR = `usr/palm/packages/${APP_ID}/`;

// Reads an .ipk independently of any build and returns its validated app files.
export function inspectIpk(data, expectedVersion) {
  const members = readAr(data);
  if (
    members.map((member) => member.name).join(",") !==
    "debian-binary,control.tar.gz,data.tar.gz"
  ) {
    throw new CheckError("the package does not have the expected ar members");
  }
  if (members[0].data.toString("latin1") !== "2.0\n") {
    throw new CheckError("the package has an unexpected debian-binary");
  }
  const controlTar = readTar(members[1].data);
  if (
    [...controlTar.files.keys()].join(",") !== "control" ||
    controlTar.directories.size > 0
  ) {
    throw new CheckError(
      "the package control archive must hold only the control file",
    );
  }
  const control = controlTar.files.get("control").toString("utf8");
  const field = (key) =>
    new RegExp(`^${key}: (.*)$`, "m").exec(control)?.[1].trim();
  if (field("Package") !== APP_ID || field("Version") !== expectedVersion) {
    throw new CheckError(
      "the package control does not match the expected ID and version",
    );
  }
  const { files, directories } = readTar(members[2].data);
  for (const directory of directories) {
    if (
      !ANCESTORS.has(directory) &&
      !`${directory}/`.startsWith(APP_DIR) &&
      !`${directory}/`.startsWith(PACKAGE_DIR)
    ) {
      throw new CheckError("the package contains a directory outside the app");
    }
  }
  const app = new Map();
  for (const [path, body] of files) {
    if (path.startsWith(APP_DIR)) {
      app.set(path.slice(APP_DIR.length), body);
    } else if (path !== PACKAGE_INFO) {
      throw new CheckError("the package contains a file outside the app");
    }
  }
  checkApp(app, expectedVersion);
  return app;
}

export function sameFiles(left, right) {
  if (left.size !== right.size) {
    return false;
  }
  for (const [path, data] of left) {
    const other = right.get(path);
    if (!other || !other.equals(data)) {
      return false;
    }
  }
  return true;
}

// Runs a webOS CLI command without a shell. Raw output is never shown; stdout stays in memory.
export function runCli(command, args, env = process.env) {
  if (!CLI_COMMANDS.has(command)) {
    return Promise.reject(new CheckError("unsupported webOS CLI command"));
  }
  const require = createRequire(import.meta.url);
  const cli = dirname(require.resolve("@webos-tools/cli/package.json"));
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [join(cli, "bin", `${command}.js`), ...args],
      {
        env,
        shell: false,
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      },
    );
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.on("error", () => resolve({ code: -1, stdout: "" }));
    child.on("close", (code) =>
      resolve({
        code: (code ?? -1) | 0,
        stdout: Buffer.concat(chunks).toString("utf8"),
      }),
    );
  });
}
