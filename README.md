# Sofaly

Sofaly is a personal webOS application planned for one LG C5. It targets webOS 25; the TV's actual version remains to be confirmed in M1. It will browse movies and series from an Xtream Codes server and aims to provide reliable audio-track selection and synchronized subtitles.

## Version 1

Connect to an Xtream account; browse movies, series, seasons and episodes; control playback with the remote; select audio and subtitles; adjust subtitle timing; save language preferences and resume playback. Live TV, multiple profiles, store publication and a transcoding server are outside v1.

## Status

M0 (setup): the local Vite app shows "Hello Sofaly" and the version from `package.json`. It uses strict TypeScript and the native DOM. Only `src/ui/` has screen code; `src/api/`, `src/store/` and `src/player/` are placeholders. No account, media service or TV is needed.

See [the specification](docs/SPEC.md) and [acceptance criteria](docs/ACCEPTANCE.md) for the planned features and device checks.

## Run locally

Use Node.js 26.13.0 LTS (see `.nvmrc` and `engines`) with npm. From the repository root:

```sh
npm ci
npm run dev
```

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

Vite uses `base: "./"` so every asset path stays relative. The provisional `es2017` build target is **to be confirmed in M1** against the C5's Chromium version. A desktop check does not establish packaged launch, remote behavior or readability from three meters on the TV.

## Security

Never commit real credentials, server URLs, TV IP addresses or passphrases. Stream URLs contain credentials: never log them and mask them in debug output. Tests and CI must use only the fake server.

## License

MIT; see [LICENSE](LICENSE).
