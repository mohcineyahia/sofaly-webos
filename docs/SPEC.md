# Sofaly specification

## Goal and usage

Sofaly is a personal webOS application for one user and one LG C5 running webOS 25. It aims to browse movies and series from an Xtream Codes account and play them with reliable audio-track selection and synchronized subtitles. It is operated from the sofa with the TV remote and installed through LG Developer Mode, not distributed through the LG Content Store.

The existing server provides audio and subtitle tracks that work on another device; whether the TV exposes and plays them correctly must be established through testing rather than assumed.

## Version 1 scope

- Sign in with an Xtream server address, username and password.
- Browse movie categories, poster grids and details; browse series, seasons and episodes.
- Play and pause, fast-forward and rewind, select an audio track and select embedded and/or external subtitles.
- Adjust subtitle timing in increments of 0.1 or 0.5 seconds in either direction.
- Save preferred audio and subtitle languages and resume previously watched content.
- Support the remote's directional, OK, Back and color buttons.

### Out of scope

Live TV and EPG, multiple accounts or profiles, parental controls, LG Content Store publication, other platforms and a relay or FFmpeg transcoding server are outside v1. A relay is a contingency, not a required component.

## Decisions and planned stack

- App name: Sofaly. Planned webOS application ID: `com.mohcineyahia.sofaly`.
- Build a standalone webOS app from scratch, without an intermediate server. Existing third-party apps may inform ideas, but their code must not be copied.
- Use TypeScript, Vite and native DOM, without a UI framework; use Vitest, ESLint and Prettier.
- Develop and test against a small Node-based fake Xtream server with test data and videos, without real credentials or a TV.
- Use `@webos-tools/cli` for packaging, installation and launch. Planned GitHub Actions checks cover lint, tests and build, with the `.ipk` available as an artifact.
- Confirm the C5's Chromium version in M1 before selecting the Vite build target.
- The repository is private during M0; make it public only after checking its history for secrets.

## Architecture

The TV application talks directly to the Xtream server over HTTP(S):

- `api/`: typed Xtream client using `player_api.php`.
- `store/`: application state and persistence using localStorage.
- `ui/`: screens and remote-control navigation.
- `player/`: HTML `<video>`, audio tracks, subtitles and subtitle timing.

These are planned responsibilities, not a claim that the directories or implementation already exist.

### Xtream API

Requests use the account credentials and an action, represented here only by placeholders:

```text
{base}/player_api.php?username={user}&password={pass}&action={action}
```

Planned actions:

| Area | Actions |
| --- | --- |
| Movies | `get_vod_categories`, `get_vod_streams`, `get_vod_info` |
| Series | `get_series_categories`, `get_series`, `get_series_info` |

Playback URL patterns:

```text
{base}/movie/{user}/{pass}/{id}.{ext}
{base}/series/{user}/{pass}/{id}.{ext}
```

The API and stream URLs contain credentials and must be treated as sensitive.

### Playback approach

Investigate `HTMLMediaElement.audioTracks` on the target TV in M1. Use native `textTracks` if webOS exposes subtitles correctly; otherwise investigate custom SRT/VTT parsing and rendering synchronized to `currentTime`, with an adjustable offset. Embedded track availability, codecs and container support are not yet confirmed.

## TV constraints

- Every essential interaction must work with the remote, with visible focus and predictable spatial navigation.
- Design readable text for a 1080p interface viewed from about three meters; the TV handles 4K.
- Large catalogs may contain thousands of titles: use pagination or grid virtualization, local caching and on-demand loading as appropriate.
- Keep CPU, memory and dependencies modest.

## Security

- Never place real Xtream credentials or server URLs in the repository, issues, pull requests, logs or project Library. Never commit TV IP addresses or passphrases.
- Enter credentials in the app and persist them only on the TV using localStorage. Local storage is not a secret vault; this is a personal-device trade-off.
- Never log stream URLs; mask sensitive URLs and credentials in debug output, including error paths.
- Tests and CI use only the fake Xtream server and synthetic data.
- Enable secret scanning, push protection and Dependabot where available; verify the repository and its history before making it public.

## Milestones

| Milestone | Outcome |
| --- | --- |
| M0 — Setup | Context documents, Vite/TypeScript skeleton, CI, app metadata, license and Developer Mode; show Hello Sofaly on the TV from a CI-built `.ipk`, inspect history for secrets and make the repository public. |
| M1 — TV exploration | Test codecs, MKV/MP4 containers, audio and text tracks, and Chromium; document C5 capabilities. |
| M2 — Xtream client | Typed client, fake server and passing tests for movie and series actions. |
| M3 — TV interface | Home, grids, details, seasons and episodes navigable entirely by remote on the TV. |
| M4 — Player | Playback, track selection, subtitle timing and language preferences; validate a multi-audio MKV in French and English with synchronized subtitles. |
| M5 — Convenience | Resume playback, favorites, search and automatic next episode; make the app usable day to day. |
| M6 — Maintenance | Developer Mode renewal script and automation, targeting a month without manual intervention. |

M0 is the current stage; these milestones describe planned work, not completed features.

## Risks and contingency

| Risk | Response |
| --- | --- |
| webOS cannot play certain audio codecs, such as DTS or TrueHD, or expose MKV tracks | Investigate in M1. If direct playback cannot meet the goal, consider an FFmpeg relay on a PC or NAS that converts to HLS and WebVTT; this plan B is outside v1. |
| Embedded subtitles are not exposed | Investigate external subtitles, including OpenSubtitles if needed, and custom synchronized rendering with an offset. |
| Developer Mode expires | Renew manually initially; investigate a renewal script in M6. |
| Large catalogs are slow | Use local caching, pagination and on-demand loading. |

## Open questions

- What are the exact webOS and Chromium versions on the C5?
- Which extensions, containers and audio codecs does the server actually provide?
- Does `get_vod_info` provide external subtitles?
- If external subtitles are needed, is an OpenSubtitles API key required?
