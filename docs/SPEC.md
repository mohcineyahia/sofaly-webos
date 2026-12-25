# Sofaly specification

The [M0-M7 acceptance criteria](ACCEPTANCE.md) define what must work and what counts as evidence for each milestone. This specification summarizes the design.

## Goal and usage

Sofaly is a personal application for one user and one LG C5. It targets webOS 25; the TV's actual version remains to be confirmed in M1. It aims to browse movies and series from an Xtream Codes account and play them with reliable audio-track selection and synchronized subtitles. It is operated from the sofa with the TV remote and installed through LG Developer Mode, not distributed through the LG Content Store.

Audio and subtitles reportedly work on another device. PC simulations can check track selection rules. Neither establishes which voice the viewer hears or whether the right subtitles appear on time. Those observations require the installed app on the C5.

## Version 1 scope

- Sign in with an Xtream server address, username and password.
- Browse movie categories, poster grids and details; browse series, seasons and episodes.
- Play and pause. Move a jump target 10 s per press, faster while the key is held, stopping at the seekable limits; seek once when the presses stop. Never scan continuously (U3).
- Select audio and subtitles independently, with an Off option for subtitles.
- Adjust subtitle timing in steps of 0.1 or 0.5 seconds, bounded from -5 to +5 seconds.
- Choose one subtitle look for every title: small, medium or large text, with or without a black background.
- Save preferred audio and subtitle languages and resume previously watched content.
- Choose the interface language for this TV: French (default) or English. Provider titles and synopses stay as the server sends them.
- Support the remote's directional, OK, Back and color buttons. Provide an ordinary-key alternative to every color shortcut.

### Out of scope

Live TV and EPG, multiple accounts or profiles, parental controls, LG Content Store publication, other platforms and a relay or FFmpeg transcoding server are outside v1. A relay is a contingency, not a required component.

## Decisions and planned stack

- App name: Sofaly. Planned webOS application ID: `com.mohcineyahia.sofaly`.
- Build a standalone webOS app from scratch, without an intermediate server. Existing third-party apps may inform ideas, but their code must not be copied.
- Use TypeScript, Vite and native DOM, without a UI framework; use Vitest, ESLint and Prettier.
- Develop on a PC against a small Node-based fake Xtream server. Use the same synthetic data and original media for checks on the C5.
- Use `@webos-tools/cli` for packaging, installation and launch. Planned GitHub Actions checks cover lint, type checks, unit tests, build and packaging, with the `.ipk` available as an artifact.
- The C5 runs Chromium 132 (measured in M1); the Vite build targets `chrome132`.
- Keep the repository private during setup. Change its visibility only if the owner explicitly approves (V1).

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

The catalog is limited to six actions (C1 and C2):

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

Investigate `HTMLMediaElement.audioTracks` and native `textTracks` on the C5 in M1. Local SRT or WebVTT rendering synchronized to `currentTime` requires readable cue times and text and a way to suppress duplicate native display. Embedded track availability, codecs and container support are not yet confirmed.

Honor **Off**. Otherwise, match the requested subtitle language first and prefer usable embedded text in that language. If none qualifies, the only fallback is to automatically select an eligible external file already available in that language for the same title and cut (L1, L2 and C2). Identify the source and show one synchronized layer that the viewer can select, adjust and turn off. Never download subtitles or use a third-party subtitle service.

On the C5, embedded subtitles of MKV files do not reach `textTracks`; the TV pipeline draws them, without offset. It omits lines of embedded ASS, and its SRT text is less sharp than Sofaly's. For ASS and SSA (owner decision, M4.1), then SRT and WebVTT (M6), Sofaly therefore reads the text from the playing MKV itself: a few long ranged requests on the same stream address, one at a time, each covering up to five minutes ahead of playback, located with the file's own index. The video in those stretches is received again and dropped, because the provider refused one small request per line; this roughly doubles the data of such a title. It draws plain text in the same layer as external files, with the offset. The TV's text stays off while Sofaly examines or reads such a track, because the TV keeps drawing for a while after being told to stop. The account may allow only one connection, so the first refusal or unexpected answer, or a video that freezes, ends the reading, with a notice. Once the file has said that the track is ASS or SSA, the TV never draws it, even then: the lines already read stay, and the viewer may choose Réessayer. An SRT or WebVTT track, or one whose format is still unknown, is given to the TV. Only a `429` naming a wait of at most 60 seconds is retried, once per playback, and an answer cut on the way is continued from there at the usual pace, unless this is the third cut within a minute. This is not a download from another source: no other address is used. Details and limits are in [TV capabilities](TV_CAPABILITIES.md).

One subtitle look applies to every title and is kept per account on the TV (M6): Petite, Moyenne or Grande, and a black background on or off. The defaults are Moyenne and on. Text drawn by Sofaly always follows it. Text drawn by the TV receives the same request, best effort: the TV cannot draw smaller than Moyenne, and a refusal leaves its own look without touching the subtitles. Unlike the offset, the look is not reset at each playback.

## TV constraints

- Every essential interaction must work with the remote, with visible focus and predictable spatial navigation.
- Design readable text for a 1080p interface viewed from about three meters; the TV handles 4K.
- Large catalogs may contain thousands of titles: use pagination or grid virtualization, local caching and on-demand loading as appropriate.
- Keep CPU, memory and dependencies modest.

## Security

- Never place real Xtream credentials or server URLs in the repository, issues, pull requests, logs or project Library. Never commit TV IP addresses or passphrases.
- Enter credentials in the app and persist them only on the TV using localStorage. Local storage is not a secret vault; this is a personal-device trade-off.
- Never log or persist stream URLs; mask sensitive URLs and credentials in debug output, including error paths.
- Tests, CI and demonstrations use only the fake Xtream server, synthetic data, original media and controlled assets.
- Before making the repository public, review its contents, commit history and collaboration discussions for secrets and private data.
- Verify branch and repository protections separately. Check visibility-dependent protections once the chosen visibility is in effect. Enable secret scanning, push protection and Dependabot where available.

## Milestones

| Milestone | Outcome |
| --- | --- |
| M0 — Setup | Context documents, Vite/TypeScript skeleton, CI, app metadata, license and Developer Mode; show Hello Sofaly on the TV from a verified CI-built `.ipk`. Publication is a separate owner decision (V1). |
| M1 — TV exploration | Test codecs, MKV/MP4 containers, audio and text tracks, and Chromium; document C5 capabilities. |
| M2 — Xtream client | Typed client, fake server and passing tests for movie and series actions. |
| M3 — TV interface | Home, grids, details, seasons and episodes navigable entirely by remote on the TV. |
| M4 — Player | Playback, track selection, subtitle timing, language preferences and basic title search; hear French, English, French before and again after a seek in one direct playback of a multi-audio MKV with synchronized French text on the C5 (L4). |
| M4.1 — Player fixes | No yellow band at the screen edges, subtitles that return after a jump, and every line of embedded ASS and SSA (L1). |
| M5 — Redesign | New visual design, left menu, Home rows, search posters and player controls, validated by the owner on the C5 and still smooth there. |
| M6 — Comfort | Resume playback, favorites and automatic playback only for an eligible, unstarted next episode (R3). |
| M7 — Maintenance | Repository security, access and release controls plus operational documentation. The original V2 proofs—unattended Developer Mode renewal and one calendar month without owner maintenance—remain deferred and unverified. |

M0 to M3 are complete. M2 provides the typed client in `src/api/`, the account and catalog cache store in `src/store/` and the fake server in `scripts/fake-xtream.mjs`. M3 provides the remote-driven screens in `src/ui/`: sign-in, Home, category strips and poster grids, details, seasons and episodes, and Account. M4 adds direct playback, Languages on Home, and a local search in each of Movies and Series that matches any part of a title and ignores leading provider tags. M4.1 adds the reading of embedded ASS and SSA. Both are closed on real playback on the C5; the checks not made there are listed in [TV capabilities](TV_CAPABILITIES.md) and [#96](https://github.com/mohcineyahia/sofaly-webos/issues/96).

## Risks and contingency

| Risk | Response |
| --- | --- |
| webOS cannot play certain audio codecs, such as DTS or TrueHD, or expose MKV audio tracks | Investigate in M1. If direct playback cannot meet the goal, report the limitation. An FFmpeg relay on a PC or NAS converting to HLS and WebVTT remains outside v1. |
| No known eligible subtitle source in the requested language | Keep subtitles off without changing audio or saved preferences. Tell the viewer why: the language is missing, the file is unsuitable or availability is unknown. Offer Retry if availability is unverified (L2). |
| The provider refuses a second connection, or interrupts the video, while Sofaly reads embedded text | Never repeat a refused request. Return the track to the TV with a notice, except ASS and SSA, which keep the lines already read. If playback itself suffers on the C5, remove the reading and document the TV's limit. |
| Developer Mode may expire | Use the actual counter and start with manual renewal. Do not assume automation is supported or permitted. Keep manual recovery available (V2). |
| Large catalogs are slow | Use local caching, pagination and on-demand loading. |

## Open questions

- What are the exact webOS and Chromium versions on the C5? Measured in M1: Chromium 132 and firmware 43.22.04 ([TV capabilities](TV_CAPABILITIES.md)); the app does not see the exact webOS release.
- Which extensions, containers and audio codecs does the server actually provide?
- Can `get_vod_info` identify an eligible external subtitle file for a movie and its exact cut?
- Independently, can `get_series_info` identify one for a specific episode and cut? Until a real response is observed, the client reads only a provisional `subtitles` list that explicitly names the movie or episode reference, and reports any other case as unknown or ineligible.
