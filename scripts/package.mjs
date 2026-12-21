import {
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL, URL } from "node:url";
import {
  CheckError,
  checkApp,
  failureMessage,
  inspectIpk,
  ipkName,
  readTree,
  runCli,
  sameFiles,
  sha256,
} from "./webos.mjs";

// Packages dist/ into ipk/ without touching dist/ or overwriting any existing output.
export async function packageApp({ root, run = runCli }) {
  const { version } = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  );
  const name = ipkName(version);
  const dist = join(root, "dist");
  if (!existsSync(dist)) {
    throw new CheckError("dist/ is missing; run npm run build first");
  }
  const built = readTree(dist);
  checkApp(built, version);

  const output = join(root, "ipk");
  if (existsSync(output) && readdirSync(output).length > 0) {
    throw new CheckError(
      "ipk/ is not empty; remove its contents explicitly before packaging",
    );
  }

  const work = mkdtempSync(join(tmpdir(), "sofaly-package-"));
  try {
    const app = join(work, "app");
    const home = join(work, "home");
    const out = join(work, "out");
    cpSync(dist, app, { recursive: true });
    mkdirSync(home);
    mkdirSync(out);
    const env = {
      ...process.env,
      APPDATA: home,
      HOME: home,
      USERPROFILE: home,
    };
    const { code } = await run(
      "ares-package",
      ["--no-minify", "--outdir", out, app],
      env,
    );
    if (code !== 0) {
      throw new CheckError(`ares-package failed (exit code ${code})`);
    }
    const produced = readdirSync(out);
    if (produced.length !== 1 || produced[0] !== name) {
      throw new CheckError(
        `ares-package produced ${produced.length} file(s) instead of ${name}`,
      );
    }
    const data = readFileSync(join(out, name));
    if (!sameFiles(inspectIpk(data, version), built)) {
      throw new CheckError("the package app files differ from dist/");
    }
    if (!sameFiles(readTree(dist), built)) {
      throw new CheckError("dist/ changed during packaging");
    }
    mkdirSync(output, { recursive: true });
    copyFileSync(join(out, name), join(output, name), constants.COPYFILE_EXCL);
    const digest = sha256(data);
    if (sha256(readFileSync(join(output, name))) !== digest) {
      throw new CheckError(
        "the copied package differs from the verified package",
      );
    }
    return { file: `ipk/${name}`, digest, files: built.size };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const result = await packageApp({ root });
    process.stdout.write(
      `package: ok (${result.files} app files)\n${result.digest}  ${result.file}\n`,
    );
  } catch (error) {
    process.stderr.write(`package: failed (${failureMessage(error)})\n`);
    process.exitCode = 1;
  }
}
