import { appendFileSync, readFileSync } from "node:fs";
import process from "node:process";
import {
  CheckError,
  failureMessage,
  ipkName,
  isWebosVersion,
} from "./webos.mjs";

// Returns the version named by a release tag "vX.Y.Z", or undefined for any other form.
export function versionFromTag(tag) {
  const match = /^v(\d+\.\d+\.\d+)$/.exec(tag ?? "");
  return match && isWebosVersion(match[1]) ? match[1] : undefined;
}

// A release tag must name exactly the version in package.json.
export function checkReleaseTag(tag, packageVersion) {
  const version = versionFromTag(tag);
  if (!version) {
    throw new CheckError("the release tag is not vX.Y.Z");
  }
  if (version !== packageVersion) {
    throw new CheckError(
      `the tag ${tag} does not match package.json version ${packageVersion}`,
    );
  }
  return { version, name: ipkName(version) };
}

if (import.meta.main) {
  try {
    const { version } = JSON.parse(readFileSync("package.json", "utf8"));
    const { name } = checkReleaseTag(process.env.GITHUB_REF_NAME, version);
    appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
    process.stdout.write(`release tag: ok (${name})\n`);
  } catch (error) {
    process.stderr.write(`release-tag: failed (${failureMessage(error)})\n`);
    process.exitCode = 1;
  }
}
