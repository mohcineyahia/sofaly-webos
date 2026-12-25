import { appendFileSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";
import {
  CheckError,
  ICONS,
  checkApp,
  failureMessage,
  inspectIpk,
  ipkName,
  readTree,
  sameFiles,
  sha256,
} from "./webos.mjs";

// `mark` is "CI <run>.<attempt>" for a CI test build, or "" for a release build, which must
// show the version alone.
export async function verifyCiPackage(root, mark) {
  const { version } = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  );
  if (mark !== "" && !/^CI [1-9]\d*\.[1-9]\d*$/.test(mark)) {
    throw new CheckError("Invalid CI build mark.");
  }

  const name = ipkName(version);
  const dir = join(root, "ipk");
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new CheckError("Expected a package directory, not a link.");
  }
  const files = readdirSync(dir, { withFileTypes: true });
  if (files.length !== 1 || !files[0].isFile() || files[0].name !== name) {
    throw new CheckError(
      "Expected exactly one regular package for this version.",
    );
  }
  const bytes = readFileSync(join(dir, name));
  if (!bytes.length) throw new CheckError("Empty package.");

  const app = inspectIpk(bytes, version);
  const built = readTree(join(root, "dist"));
  const info = checkApp(built, version);
  if (!sameFiles(app, built)) {
    throw new CheckError("The package differs from this build.");
  }
  for (const key of Object.keys(ICONS)) {
    const original = readFileSync(join(root, "public", `${key}.png`));
    if (!app.get(info[key]).equals(original)) {
      throw new CheckError(
        "The package differs from the original launcher icons.",
      );
    }
  }
  await verifyBuildMark(app, version, mark);
  return { version, name, sha256: sha256(bytes) };
}

// Run only the linked classic entry from the IPK, not a loose file in dist.
export async function verifyBuildMark(app, version, mark) {
  const window = new Window({
    settings: { disableJavaScriptFileLoading: true },
  });
  try {
    const document = new window.DOMParser().parseFromString(
      app.get("index.html").toString("utf8"),
      "text/html",
    );
    const scripts = document.querySelectorAll("script");
    const src = scripts[0]?.getAttribute("src");
    const entry = src?.startsWith("./") && app.get(src.slice(2));
    if (
      scripts.length !== 1 ||
      !entry ||
      !scripts[0].matches("[defer]:not([type]):not([crossorigin])")
    ) {
      throw new CheckError("Expected one local classic application entry.");
    }
    runInNewContext(
      entry.toString("utf8"),
      { document },
      {
        timeout: 2000,
        displayErrors: false,
      },
    );
    if (
      document.querySelector("main p")?.textContent !==
      `Version ${version}${mark ? ` (${mark})` : ""}`
    ) {
      throw new CheckError("The application does not show this build.");
    }
  } finally {
    await window.happyDOM.close();
  }
}

if (import.meta.main) {
  try {
    const { env } = process;
    const mark =
      env.SOFALY_RELEASE_BUILD === "true"
        ? ""
        : `CI ${env.GITHUB_RUN_ID}.${env.GITHUB_RUN_ATTEMPT}`;
    const { version, name, sha256: digest } = await verifyCiPackage(".", mark);
    appendFileSync(env.GITHUB_OUTPUT, `path=ipk/${name}\n`);
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      [
        mark ? "### Verified CI package" : "### Verified release package",
        `- ${env.GITHUB_EVENT_NAME} revision: \`${env.GITHUB_SHA}\``,
        `- Version: \`${version}\``,
        mark
          ? `- Build mark (run ID and attempt): \`${mark}\``
          : "- Build mark: none (release build, version only)",
        `- Package: \`${name}\``,
        `- Raw IPK SHA-256: \`${digest}\``,
        "",
      ].join("\n"),
    );
  } catch (error) {
    process.stderr.write(
      `verify-ci-package: failed (${failureMessage(error)})\n`,
    );
    process.exitCode = 1;
  }
}
