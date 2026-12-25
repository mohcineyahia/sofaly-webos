# Install Sofaly on the TV

This guide installs a verified Sofaly package on an LG webOS TV in Developer Mode. It uses placeholders only. Never write a real TV address, passphrase, key, device list or raw command output into the repository, an issue, a pull request, a log or the project Library.

> **Status:** on 25 December 2026, the owner installed and launched release v1.0.0 on an LG C5 using the documented release path, with step-by-step guidance and no uninstall. The account remained available and one video started. This does not establish an unassisted installation or validate every step in this guide.

## Before you start

- **Project toolchain:** `npm ci` installs the pinned webOS CLI (`@webos-tools/cli`) from `package-lock.json`. The npm scripts call it directly and never use `npx`.
- **Pairing data:** `ares-setup-device` and `ares-novacom` store the device list and SSH key in your user profile (`%APPDATA%\.webos\tv` on Windows, `~/.webos/tv` elsewhere). That data belongs to your PC account only. Never copy it into the repository.
- **Running the CLI yourself:** run the project's copy from the repository root, for example `.\node_modules\.bin\ares-device.cmd` in PowerShell or `./node_modules/.bin/ares-device` elsewhere. Do not use `npx`: if the local CLI is missing, it may offer to download one.
- **PowerShell placeholders:** commands below are for PowerShell. Keep every `<PLACEHOLDER>` inside double quotes (PowerShell reserves `<`). Replace it with your value, which may contain spaces.
- **Pasting blocks:** paste each block in step 3 whole. Each block is a single command that stops at the first failed check with `Stop: …` and does nothing after it.

**Already paired?** If this PC was paired before and the Developer Mode app still shows time remaining, skip steps 1 and 2 and go to [release installation](#install-a-github-release-instead), or step 3 for a CI test build. A later TV error or `running: unknown` does not by itself mean that the pairing is lost. Stop, check the Developer Mode app and the connection (step 2, item 3), then decide.

## 1. Turn on Developer Mode

Follow [LG's Developer Mode guide](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app):

1. On the TV, install the **Developer Mode** app from LG Apps and sign in with your LG Developer account.
2. Turn on **Dev Mode Status**. The TV reboots.
3. Open the Developer Mode app again and note the remaining session time.

## 2. Pair the PC once

1. Register the TV under the alias `tv`:

   ```powershell
   .\node_modules\.bin\ares-setup-device.cmd
   ```

   Choose **add** and enter the alias `tv`, the TV address, port `9922` and user `prisoner`. Leave the password empty.

2. In the Developer Mode app, turn on **Key Server**, then fetch the key:

   ```powershell
   .\node_modules\.bin\ares-novacom.cmd --device tv --getkey
   ```

   Type the passphrase shown on the TV when prompted. Do not write it down anywhere else.

3. Check the connection without sharing its output:

   ```powershell
   .\node_modules\.bin\ares-device.cmd --system-info --device tv
   ```

To use another alias, register it the same way and set it before running the npm scripts. Use 1 to 32 characters: a letter or digit first, then letters, digits, `-` or `_`. Scripts always pass the alias explicitly; an unknown alias fails and never falls back to a default device.

```powershell
$env:SOFALY_TV_DEVICE = "<DEVICE_ALIAS>"
```

## 3. Install a CI package

For test builds, install only the package from a verified CI run. Never rebuild it or substitute a local build. For normal installation, use a [GitHub Release](#install-a-github-release-instead).

**Prerequisite:** a clean copy of this repository, already at the exact push SHA, where `npm ci` has already been run. `npm ci` installs exactly the locked versions, including the webOS CLI. Run every block from the repository root, in the same PowerShell window. This guide never changes branches or installs dependencies.

Steps 1 to 3 do not contact the TV. **If anything is missing, differs, fails or is in doubt, stop.** Do not install, launch or uninstall anything, and do not try another package. Find the cause first.

Each block runs only if the previous block succeeded in the same PowerShell window; otherwise it prints `Stop: …` and does nothing. **To retry after a stop,** fix the cause, then paste every block again from step 2: step 2 clears all earlier results. Step 3 needs a folder that does not exist yet: add a suffix such as `-2` to the folder name. Never reuse or empty a folder from a failed attempt.

1. **Pick the run.**
   - Choose the green CI run for the intended push to `main`. Use the attempt that produced the artifact.
   - Note these full values:
     - the run ID (`GITHUB_RUN_ID`, the number in `…/actions/runs/<RUN_ID>`), not the run number;
     - the attempt number;
     - the 40-character push SHA;
     - the version, as in the package name `com.mohcineyahia.sofaly_<VERSION>_all.ipk`;
     - the artifact ID;
     - the artifact digest, without any `sha256:` prefix;
     - the `.ipk` SHA-256 from the run summary.

2. **Check the local copy (read-only).** This must print `local copy: ok`. It stops if a git command fails, even without output:

   ```powershell
   . {
     $localOk = $false; $ipk = $null; $installed = $false
     $head = git rev-parse HEAD
     if ($LASTEXITCODE -ne 0 -or $head -ne "<PUSH_SHA>") { throw "Stop: HEAD is not the push SHA." }
     $changes = git status --porcelain
     if ($LASTEXITCODE -ne 0 -or $changes) { throw "Stop: the copy is not clean." }
     if ((Get-Content -Raw -LiteralPath package.json -ErrorAction Stop | ConvertFrom-Json).version -ne "<VERSION>") { throw "Stop: the version differs." }
     foreach ($bin in "ares-install", "ares-launch") {
       if (-not (Test-Path -LiteralPath ".\node_modules\.bin\$bin.cmd")) { throw "Stop: run npm ci at this revision first." }
     }
     $localOk = $true
     "local copy: ok"
   }
   ```

3. **Check, extract and compare the package.** Download the artifact ZIP with the artifact ID from step 1. This must print `package checks: ok`. The block stops at the first failure:
   - if step 2 has not succeeded;
   - before listing the ZIP if its digest differs;
   - before extracting if the ZIP holds anything other than the single expected package;
   - if the folder already exists or cannot be created (git ignores `delivery/`);
   - if extraction fails;
   - if the extracted package differs from the run summary.

   ```powershell
   . {
     $ipk = $null; $installed = $false
     if (-not $localOk) { throw "Stop: step 2 has not succeeded." }
     $zip = "<PATH_TO_ARTIFACT_ZIP>"
     $dir = "delivery\<RUN_ID>-<ATTEMPT>"
     $name = "com.mohcineyahia.sofaly_<VERSION>_all.ipk"
     if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip -ErrorAction Stop).Hash -ne "<ARTIFACT_DIGEST>") { throw "Stop: the ZIP digest differs." }
     $entries = @(tar -tf $zip)
     if ($LASTEXITCODE -ne 0 -or $entries.Count -ne 1 -or $entries[0] -cne $name) { throw "Stop: the ZIP must hold only $name." }
     if (Test-Path -LiteralPath $dir) { throw "Stop: $dir already exists." }
     New-Item -ItemType Directory -Path $dir -ErrorAction Stop | Out-Null
     tar -xf $zip -C $dir
     if ($LASTEXITCODE -ne 0) { throw "Stop: extraction failed." }
     if ((Get-FileHash -Algorithm SHA256 -LiteralPath "$dir\$name" -ErrorAction Stop).Hash -ne "<IPK_SHA256>") { throw "Stop: the package digest differs." }
     $ipk = "$dir\$name"
     "package checks: ok"
   }
   ```

4. **Install it.** This is the first TV call. It must end with `install: ok`, then `install step: ok`:

   ```powershell
   . {
     $installed = $false
     if (-not $ipk) { throw "Stop: step 3 has not succeeded." }
     npm.cmd run -s install:tv -- $ipk "<IPK_SHA256>"
     if (-not $? -or $LASTEXITCODE -ne 0) { throw "Stop: the installation did not succeed." }
     $installed = $true
     "install step: ok"
   }
   ```

   **Before the TV call,** the script checks the relative path, the name, the SHA-256 and the archive again. It refuses the package if the app ID (`com.mohcineyahia.sofaly`), title, type, entry point, version or icons do not match.

   **Then it asks the TV which apps are running:**
   - If Sofaly is listed, it closes it first. If the close fails, it stops without installing.
   - If the list names other apps but not Sofaly, it installs directly.
   - If the list is empty (`running: empty`), it asks the TV which Developer Mode apps are installed. With `installed: yes`, it closes Sofaly first and stops without installing if the close fails. With `installed: no`, it installs directly.
   - In any other case, it prints `running: unknown` or `installed: unknown` and stops without installing.

   The pinned CLI prints an empty running list both when nothing runs and when the TV answers without a list, as webOS 11 does, so the installed list decides. The TV may refuse to close Sofaly when it is not open: open Sofaly on the TV, then paste this block again. If a state is unknown, paste this block again once. If it is still unknown, stop. The script prints only the step, its result and exit codes.

5. **Launch it and check the first screen.** This must end with `launch: ok`, then `launch step: ok`:

   ```powershell
   . {
     if (-not $installed) { throw "Stop: step 4 has not succeeded." }
     npm.cmd run -s launch:tv
     if (-not $? -or $LASTEXITCODE -ne 0) { throw "Stop: the launch did not succeed." }
     "launch step: ok"
   }
   ```

   Success is visible on the TV. Sofaly opens on its first screen, which shows **Sofaly** and `Version <VERSION>`. Beside the version is a build mark naming the run ID and attempt from step 1.

   If the mark is missing, differs or is ambiguous, the TV may be showing an older installation. Stop. Do not uninstall, reinstall or try another package; report the mismatch.

The script checks the package and the digest you give it; it does not prove where the package came from. Steps 1 to 3 provide that proof.

### Install a GitHub Release instead

Choose a published version from [GitHub Releases](https://github.com/mohcineyahia/sofaly-webos/releases). One command replaces steps 1, 3 and 4. It needs the [GitHub CLI](https://cli.github.com/) signed in (`gh auth status`) and, as above, a clean copy of this repository where `npm ci` has been run:

```powershell
. {
  $installed = $false
  npm.cmd run -s install:release -- "v<VERSION>"
  if (-not $? -or $LASTEXITCODE -ne 0) { throw "Stop: the release installation did not succeed." }
  $installed = $true
  "release install: ok"
}
```

It downloads the release's `.ipk` and its `.sha256` file into a new `delivery\v<VERSION>-…` folder and checks that the package matches that SHA-256. It then runs `gh attestation verify`, which proves the package was built by this repository's release workflow for that exact tag on a GitHub-hosted runner. Only then does it install through the same path as `install:tv` (step 4) and print `download: ok`, `sha256: ok`, `attestation: ok`, then the TV steps. If any check fails it stops before contacting the TV. It must end with `release install: ok`; then launch with the step 5 block in the same PowerShell window and check the visible version on the TV. A release shows `Version <VERSION>` without a build mark. A matching version alone does not establish the identity of the installed build. To roll back, install the previous release the same way.

## 4. Keep Developer Mode active

The Developer Mode session is time-limited. While time remains and the TV is online, open the Developer Mode app and press **EXTEND**. A session that has run out cannot be extended.

According to LG, Developer Mode is turned off at the next reboot after the remaining time runs out, and also after ten reboots without a network connection. Turning it off uninstalls the Developer Mode apps, including Sofaly. To recover, turn Developer Mode on again, check the pairing (step 2) and reinstall a [verified release](#install-a-github-release-instead).

## 5. Run the capability probe

This measures what the TV can play and sends the result to this PC. Install a CI package that contains the probe first (step 3), keep the TV on, then run from the repository:

```powershell
npm.cmd run probe:tv
```

The command starts a temporary collector on this PC, closes and relaunches Sofaly with the collector address as a launch parameter, and waits up to 5 minutes. The probe screen opens by itself and plays short test clips with a quiet tone. When the TV has sent its result, the command prints `report: saved to probe-results/probe-<date>.json` and a short summary, then stops the collector.

- If Windows asks whether Node.js may communicate on private networks, allow it; the collector only listens while the command runs.
- If the PC has several network addresses and the TV cannot reach the chosen one, set `SOFALY_COLLECTOR_HOST` to the PC's LAN address for that run only. Do not write it in a committed file.
- `probe-results/` is ignored by Git. Share its JSON file with the maintainer; it holds no credentials.
- Fallback: if the command times out, open Sofaly with the remote, select **Tester le téléviseur**, wait for the summary line and photograph the screen (scroll with the arrow keys).
