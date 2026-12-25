# Sofaly

[![CI](https://github.com/mohcineyahia/sofaly-webos/actions/workflows/ci.yml/badge.svg?branch=main&event=push)](https://github.com/mohcineyahia/sofaly-webos/actions/workflows/ci.yml)

**Project guide:** [mohcineyahia.github.io/sofaly-webos/architecture.html](https://mohcineyahia.github.io/sofaly-webos/architecture.html), an interactive page on how the app is built and how the project lives. It is published from [docs/architecture.html](docs/architecture.html) and is not part of the TV app.

Sofaly is a personal webOS application planned for one LG C5. It targets webOS 25; the TV's actual version remains to be confirmed in M1. It will browse movies and series from an Xtream Codes server and aims to provide reliable audio-track selection and synchronized subtitles.

## Version 1

Connect to an Xtream account; browse movies, series, seasons and episodes; control playback with the remote; select audio and subtitles; adjust subtitle timing and look; save language preferences and resume playback. Live TV, multiple profiles, store publication and a transcoding server are outside v1.

## Status

M0 (setup): the local Vite app shows the Sofaly wordmark and the version from `package.json`. It uses strict TypeScript and the native DOM. No account, media service or TV is needed.

M1 (TV exploration): a launch with a collector address (`npm run probe:tv`) opens a capability probe (`src/player/probe.ts`, `src/ui/probe.ts`). It plays short synthetic clips from `public/media/` and shows a French results table: Chromium and webOS versions, announced formats, clip playback, decoded audio, audio and text tracks, external WebVTT and track switching before and after a seek. The clips are license-free (test pattern and sine tones) and regenerated with `node scripts/make-clips.mjs` (requires ffmpeg). The visual rules are in [docs/DESIGN.md](docs/DESIGN.md).

M2 (Xtream client): the typed client in `src/api/`, the account and catalog cache store in `src/store/` and the fake server in `scripts/fake-xtream.mjs`.

M3 (TV interface): sign-in with an on-screen keyboard, Home, category strips and 6-column poster grids, movie and series details with seasons and episodes, and the Account screen, all driven by the remote (`src/ui/`). Back closes exactly one layer, and a hint appears after 10 s of blocked presses. M3 was accepted on the TV ([#78](https://github.com/mohcineyahia/sofaly-webos/issues/78)).

M4 (player and search): the app opens movie and episode streams in a direct player, with audio and subtitle selection, subtitle timing, and language preferences. Movies and Series each search their loaded catalog for any part of a title, ignoring leading provider tags such as `|FR|`, and list title starts first. If the full list has no searchable titles, the app can use the available category lists and shows that coverage is unconfirmed. When the TV hides embedded subtitles from the web player, they come from the TV media pipeline (`com.webos.media`): language choice and Off only, no offset, and an unsupported API (see `docs/TV_CAPABILITIES.md`). The TV omits lines of embedded ASS and draws SRT less sharply, so Sofaly reads ASS, SSA, SRT and WebVTT text from the MKV itself during playback and draws it with the offset, at the cost of receiving most of the file a second time. M4 and its fixes (M4.1) were checked on the C5 with the owner's server; the fixture-only checks and the external subtitle offset remain open in [#96](https://github.com/mohcineyahia/sofaly-webos/issues/96).

M6 watch history: Home offers Continue watching for films and exact episodes, with one tile per series for its most recent episode. Resume points start at 30 seconds and disappear at 95% of a known duration or on confirmed end. Once an episode is finished, Sofaly looks up the next one in fresh series details: the series stays in the row on that episode, which starts from the beginning, and leaves the row only after its last episode. A Continue tile opens a prompt to resume, start over or open the title's detail. Progress bars show how far a title was watched on Continue tiles, on started and finished episodes in the series detail, and on a movie's Play button when a position is saved. The Home menu opens History and Favorites, each with films and series apart; a title can be removed from History, or all of it cleared, which also removes it from Continue watching and clears its resume point without touching favorites. History keeps at most 200 recent items for the configured account, on this TV only, without cloud sync or saved stream addresses. A temporary in-memory session loses its history on close. Uninstalling Sofaly, including removal after Developer Mode expires, loses local history.

At the end of an episode, Sofaly checks the series again. A verified, unstarted successor has a 10-second countdown with Cancel focused and a separate Play now action. Previously started episodes always wait for a choice. Missing or uncertain details or history stop the transition. Confirmed audio and subtitle choices carry over when each uniquely matches a track on the next file; otherwise the usual track-selection rules apply. During an episode, the controls also show Next episode once that check confirms a successor; it pauses the episode and opens the next one at once (resuming it if started) under the same checks and track rules, and Back returns to the paused episode.

M6 favorites: from Play or a season button, press Up and OK to toggle the favorite, then Down to return. Home shows the saved movies and series together; each section offers a Favorites filter for its own titles. The app keeps up to 200 IDs per account on this device and hides titles absent from the available catalog without removing their saved IDs.

M6 track choices: Sofaly remembers explicitly chosen, confirmed audio and subtitles (including Off) for up to 200 movies or exact episodes per account. An MKV subtitle choice is saved only after Sofaly validates the track and its index or the TV confirms activation. A title's own choice takes priority over the previous episode's carried track and the default languages. If a saved track is missing or ambiguous, the usual language fallback applies without replacing the saved choice. A provider replacement matches only when the announced language, kind and label still identify exactly one track.

Typing a search from a phone (M6): in Search's keyboard, Up from the first row of keys focuses a real text input. The TV's own keyboard then opens, and the LG ThinQ phone app can type into it; the remote keys, Effacer and Tout effacer keep editing the same text. This native path is still to confirm on the TV ([#146](https://github.com/mohcineyahia/sofaly-webos/issues/146)).

Interface language (M6): Languages offers French (default) or English for every interface string, including menus, notices, errors, the keyboard and the player. The choice belongs to this TV, not to an account, so it also applies before sign-in; saving a new one redraws the interface from Home. Provider titles and synopses stay as the server sends them, and diagnostic readouts stay in French. Strings live next to their screen in `messages(fr, en)` tables (`src/ui/i18n.ts`); the English table must have every French key, which the type check enforces.

Diagnostic (M7): Home's menu ends with Diagnostic, a read-only screen that checks whether the server answers and accepts the account, and shows the installed version and build mark, when the catalog was last refreshed and how much of the TV's storage Sofaly uses, including the catalog cache against its 2 MB budget. It never shows the server address or credentials and has no subscription-expiry alert. Check again repeats the network checks; Back closes it. Once per session, Sofaly also reads the latest [GitHub Release](https://github.com/mohcineyahia/sofaly-webos/releases) through the public API, without a token. When it is newer, Home adds a short line beside the version and Diagnostic shows the PC command that installs it (`npm run install:release -- vX.Y.Z`). Nothing installs by itself, and an offline or failed check shows nothing.

See [the specification](docs/SPEC.md) and [acceptance criteria](docs/ACCEPTANCE.md) for the planned features and device checks.

## Verify a CI package

The `ci` job checks pull requests and pushes to `main`. The badge tracks only `main` pushes. For TV installation, use only a **successful CI run for a push to `main`** at the intended commit SHA.

In GitHub Actions, open the intended attempt. Under **Artifacts**, download `sofaly-<revision>-<run_id>-<run_attempt>` matching the artifact ID in the job summary. Keep the original ZIP intact **outside the repository**. Do not use the source code ZIP.

Follow section 3 of _Install Sofaly on the TV_ in order. Do not create the delivery folder or extract the ZIP yourself. Step 3 checks **ZIP SHA-256** before extraction and **Raw IPK SHA-256** on the extracted `.ipk`. **For a PC-only check, stop after step 3**, before any device command.

On a fresh TV launch, compare the version and `CI <run_id>.<run_attempt>` with the summary. CI does not test the TV.

**Stop if anything is missing, expired or inconsistent.** Download the same artifact again or request an authorized rerun for the same commit. Recheck both hashes for that attempt. Never substitute a local build.

## Run locally

Use Node.js 26.13.0 LTS (see `.nvmrc` and `engines`) with npm. From the repository root:

```sh
npm ci
npm run dev
```

For catalog and player work, `npm run fake:xtream` starts the synthetic Xtream server on `127.0.0.1:8787` (pass another port as an argument). It serves only invented data for the synthetic accounts in `scripts/fake-xtream.mjs`; tests start their own instance. The `synthetic-showcase` account (`scripts/fake-showcase.mjs`) lists invented movies and series in several categories with posters and backdrops drawn by the server as SVG, to check and capture the interface with artwork. The `Titre commun` MKV contains a media clock, French and English voices and embedded SubRip. The same cut has French and English WebVTT and SubRip sidecars under `public/media/player/`. The synthetic API lists the WebVTT sidecars. Regenerate the fixture with `scripts/make-player-fixture.ps1` on Windows with FFmpeg and installed French and English text-to-speech voices.

For the owner's C5 fixture check only, the synthetic server can listen on the trusted local network: `npm run fake:xtream -- 8787 --lan`. Enter the PC's local address and a synthetic account in the app, then stop the server with Ctrl+C after the check. Do not expose the port to the internet. Development and CI never use a real provider.

For an owner-run catalog diagnostic, use the same account as on the TV. In PowerShell 7, enter the values locally and never paste them into chat or put them in a file:

```powershell
try {
  $env:SOFALY_DIAG_SERVER = Read-Host -MaskInput 'Server'
  $env:SOFALY_DIAG_USERNAME = Read-Host -MaskInput 'Username'
  $env:SOFALY_DIAG_PASSWORD = Read-Host -MaskInput 'Password'
  $env:SOFALY_DIAG_PREFIX = Read-Host -MaskInput 'Same title prefix as on TV'
  npm run diag:catalog
} finally {
  Remove-Item Env:SOFALY_DIAG_SERVER, Env:SOFALY_DIAG_USERNAME, Env:SOFALY_DIAG_PASSWORD, Env:SOFALY_DIAG_PREFIX -ErrorAction SilentlyContinue
}
```

`npm run diag:catalog -- "<PREFIX>"` also accepts a prefix argument; use the masked input to keep a real prefix out of shell history. Compare the structure and match counts with the TV's diagnostic line after an empty search. The CLI reports types for recognized keys and counts other keys without showing them, since a provider can use titles or references as keys. No response values or connection details are printed.

Open the local app at 1920 x 1080 without using a mouse. Check that the title and version fit, and that the single focus outline is visible immediately. Use Tab and Shift+Tab to leave and return to the greeting. Arrow keys, Enter and Escape should not open anything or move focus to another app element. Stop the server with Ctrl+C.

## Check a clean build

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run preview
```

ESLint checks the code and TypeScript checks types. Vitest tests startup in a simulated DOM and runs a real production build in memory to check its output. Run `npm run format` to apply Prettier to source and configuration files without rewriting the project documents.

Repeat the keyboard and layout checks in the production preview, then open `dist/index.html` directly in a desktop browser without a server or network access. The page must look and behave the same way.

Packaged webOS apps are loaded from the file system. Chromium blocks module scripts and `crossorigin` stylesheets loaded from file URLs, so the production build emits one classic script bundle. `index.html` loads that bundle with `defer` and links a plain local stylesheet. `vite.config.ts` rewrites only the tags Vite generates and stops the build if their form changes. `npm run dev` still uses Vite's normal module server.

Vite uses `base: "./"` so every asset path stays relative. The build targets `chrome132`, the Chromium version measured on the C5 (see [TV capabilities](docs/TV_CAPABILITIES.md)). A desktop check does not establish packaged launch, remote behavior or readability from three meters on the TV.

## Package for webOS

```sh
npm run build
npm run package
```

The build also writes `dist/appinfo.json` with the version from `package.json`, which must be three integers without leading zeros, and copies the launcher icons from `public/`. `npm run package` checks `dist/`, then packages a temporary copy with the pinned webOS CLI, without minification and in an isolated CLI profile. It verifies the archive against `dist/` byte for byte and copies the single `com.mohcineyahia.sofaly_<version>_all.ipk` into `ipk/`. It never rebuilds, never changes `dist/` and stops if `ipk/` is not empty. It prints the package's SHA-256; two packagings may or may not share a digest, so identify each package by its own.

To install a CI package on the TV, follow [Install Sofaly on the TV](docs/INSTALL_ON_TV.md).

## Releases

Pushing a `vX.Y.Z` tag on `main` runs `.github/workflows/release.yml`. It stops unless the tag matches the `package.json` version and the commit is on `main`, then runs the same checks as CI, builds and verifies the package, attests its build provenance, and creates a GitHub Release with the `.ipk`, its `.sha256` file and notes generated from the merged pull requests. Running the workflow manually from `main` is a dry run: it builds, verifies and attests the package but never creates a release. `npm run install:release -- vX.Y.Z` installs a release on the TV after checking its SHA-256 and attestation; see [Install Sofaly on the TV](docs/INSTALL_ON_TV.md).

## Security

Never commit real credentials, server URLs, TV IP addresses or passphrases. Stream URLs contain credentials: never log them and mask them in debug output. Tests and CI must use only the fake server.

## License

MIT; see [LICENSE](LICENSE).
