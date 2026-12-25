import { expect, test, vi } from "vitest";
import process from "node:process";
import { doctor } from "./doctor.mjs";

const PIN = "26.13.0";
const CLI = "synthetic-cli";

function runDoctor(options = {}) {
  const lines = [];
  const run = vi.fn(() => true);
  const result = doctor({
    nodeVersion: PIN,
    platform: "linux",
    cli: () => CLI,
    run,
    report: (line) => lines.push(line),
    ...options,
  });
  return { result, lines, run };
}

test("checks tools without contacting a TV by default", () => {
  const { result, lines, run } = runDoctor();
  expect(result).toBe(true);
  expect(lines).toEqual([
    "Node.js pin: ok",
    "npm: ok",
    "Git: ok",
    "GitHub CLI: ok",
    "local webOS CLI: ok",
  ]);
  expect(run).toHaveBeenCalledTimes(3);
});

test("reports mismatched Node and missing tools without leaking output", () => {
  const lines = [];
  const result = doctor({
    nodeVersion: "0.0.0",
    platform: "linux",
    cli: () => undefined,
    run: () => false,
    report: (line) => lines.push(line),
  });
  expect(result).toBe(false);
  expect(lines).toEqual([
    "Node.js pin: failed",
    "npm: failed",
    "Git: failed",
    "GitHub CLI: failed",
    "local webOS CLI: failed",
  ]);
});

test("checks the selected TV only when requested and hides its alias", () => {
  const run = vi.fn((command) => command !== process.execPath);
  const { result, lines } = runDoctor({
    args: ["--tv"],
    env: { SOFALY_TV_DEVICE: "synthetic-device" },
    run,
  });
  expect(result).toBe(false);
  expect(run).toHaveBeenLastCalledWith(process.execPath, [
    CLI,
    "--system-info",
    "--device",
    "synthetic-device",
  ]);
  expect(lines.at(-1)).toBe("TV connection: failed");
  expect(lines.join("\n")).not.toContain("synthetic-device");
});

test("reports a successful connection only when the TV command succeeds", () => {
  const { result, lines, run } = runDoctor({
    args: ["--tv"],
    env: {},
  });
  expect(result).toBe(true);
  expect(run).toHaveBeenLastCalledWith(process.execPath, [
    CLI,
    "--system-info",
    "--device",
    "tv",
  ]);
  expect(lines.at(-1)).toBe("TV connection: ok");
});

test("rejects an invalid alias or arguments without making a TV call", () => {
  const invalidAlias = runDoctor({
    args: ["--tv"],
    env: { SOFALY_TV_DEVICE: "invalid alias" },
  });
  expect(invalidAlias.result).toBe(false);
  expect(invalidAlias.run).toHaveBeenCalledTimes(3);
  expect(invalidAlias.lines.at(-1)).toBe("TV connection: failed");

  const invalidOption = runDoctor({ args: ["--other"] });
  expect(invalidOption.result).toBe(false);
  expect(invalidOption.run).not.toHaveBeenCalled();
});
