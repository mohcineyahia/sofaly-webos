# Sofaly | What must work on the LG C5

**M0-M7 acceptance criteria.** All five sections are required. **No implementation or device results are implied.**

The goal is to pick a movie or episode from the sofa, hear the selected voice and read the right subtitles at the right time. A menu change is not proof of playback. The target is one LG C5, one account and a packaged webOS app using direct playback. No live TV, EPG, profiles, parental controls, store release, other platforms, relay or transcoding in v1.

This document supplements [the Sofaly specification](SPEC.md). It consolidates the TV journeys, player, catalog and delivery requirements. The last table maps the initial review findings to the relevant criteria.

| Area | What the viewer or owner can expect | Cases |
| --- | --- | --- |
| 1. Player | Keep timing adjustments within the current playback and text track. Verify both audio round trips in a single playback. Measure subtitle availability and rendering separately. | L1-L4 |
| 2. Access and catalog | Stay within the six catalog actions. Protect the active account during replacement and keep All usable without categories. Apply the catalog and storage limits below. | C1-C4, E1 |
| 3. Remote | Use the French six-column layout, one visible focus and one layer per Back press. A late response must not take back focus. Provide ordinary-key alternatives to color shortcuts. | U1-U4 |
| 4. Resume and comfort | Preserve eligible progress, preferences and favorites on ordinary restart. Only a known, eligible, unstarted successor gets a countdown. | R1-R4 |
| 5. Delivery and continuity | Trace the installed package to its build. Require separate proof of unattended renewal and a month without maintenance. Keep manual recovery available. | V1-V2 |

| Evidence | Boundary |
| --- | --- |
| Observed | At the M0 baseline, the repository contained project documentation and a license, not an executable application. |
| Reported | Playback worked on Android. In another TV player, subtitles sometimes first appeared halfway through a title, never appeared, or were slightly out of sync. No consistent trigger or cause is established. Successful LG setup and PC pairing do not prove Sofaly playback. |
| Owner decision | D6 option A and D3/D6 choice 1: match the requested subtitle language first. Prefer embedded text within that language. If only an eligible external file offers it, use that file automatically and identify the source. |
| Owner decision | D3: when preferred audio is confirmed absent, use the sole main track or the title's unique main default and notify the viewer. With several main tracks and no single default, start the first main track marked default, otherwise the first main track, and notify the viewer (owner preference after the M6 TV test, #168); the viewer can change it in the Audio panel. With several tracks in the preferred language, start the first of them. Missing preferred subtitles stay off with notice. Preserve saved preferences. |
| Owner decision | D3: give the TV 5 seconds to confirm a requested audio or subtitle track change. If still unconfirmed, offer Retry and Back. Never time the viewer's choice. |
| Owner decision | D4: normal playback should need no adjustment. Use guided steps of 0.1 or 0.5 seconds, bounded from -5 to +5 seconds inclusive, without wrapping. Preserve the offset across seeks and reset on a subtitle track change. Defer speech-based alignment beyond v1. |
| Owner decision | M4 exception to L1/D4 (option A): when the web player exposes no embedded text, embedded subtitles drawn by the TV pipeline (`com.webos.media`) offer language choice and Off only, without offset. An eligible external file in the requested language comes first and keeps the offset. This unsupported API may be blocked by LG's ACG enforcement (March 2027); see `TV_CAPABILITIES.md`. |
| Owner decision | M4.1: the TV pipeline omits lines of embedded ASS. For embedded ASS and SSA only, Sofaly reads the text from the MKV during playback and draws it itself as plain text, with the full D4 offset. SRT and other formats stay with the TV pipeline. One subtitle request at a time, never repeated automatically, except once after a `429` that names a short wait; the first refusal returns the track to the TV with a notice. |
| Owner decision | M5 change to M4.1, after a TV retest: once a track is known to be ASS or SSA, the TV never draws it, even after the reading stops. The lines already read stay, with a notice that leads to Réessayer. This replaces the return to the TV above, except while the format is unknown. Confirmed on the C5 (CI 51662136302): about ten minutes of the failing series with jumps, controls and panels, `texte TV jamais activé`, and the reading never stopped. |
| Owner decision | Second M5 change to M4.1, kept by the owner after the TV test: an answer cut on the way, after some of the text stretch has arrived, is continued with a new request at the usual pace, one request at a time. The third cut within a minute ends the reading. This relaxes "never repeated automatically" above; refusals are still never repeated. Checked only on PC with the fake server: no answer was cut or refused during the C5 test, so neither this continuation nor Réessayer has been seen on the C5. |
| Owner decision | M6 change to M4.1, after a TV test (#166): the owner found SRT text drawn by the TV less sharp than Sofaly's. Sofaly now reads and draws embedded SRT and WebVTT too, under the same request rules, with the same look and offset. If the reading fails, these tracks go to the TV with a notice; ASS and SSA still never do. Text drawn by Sofaly also sits lower on the screen, and steps up while the controls are shown. |
| Owner decision | The fixtures, measurement tolerances, defaults, remote mapping, catalog budgets, resume rules and delivery safeguards in sections 1-5 are acceptance criteria, not measurements. |
| Assumed | The synthetic fixtures isolate each behavior. Success with them does not establish compatibility with personal titles or the provider. |
| Unresolved | Actual runtime, remote events, media capabilities, provider contracts, device storage and supported renewal mechanism. Establish each separately under E2. |

**Scope.** E1-E2 apply across all five sections. L1 excludes third-party subtitle services and downloads.

## 1. Hear the right voice and read the right words (M1, M4)

### L1. What counts as a working player

**Common requirement.** In the installed app on the C5, play the seekable multi-audio MKV directly. In **one playback of that same MKV**, hear French, English, French before a seek and French, English, French again after it. Hear exactly one correct voice at a time. Independently select French or English text, turn it off and adjust it. A working MP4, separate playbacks, a built-in player or a desktop demonstration cannot substitute for this result.

**Subtitle source policy (D6 option A and D3/D6 choice 1).** Honor Off. Otherwise, match the requested language first and prefer a usable embedded track in that language. If embedded subtitles are inaccessible, not adjustable or missing the requested language, automatically use an eligible external file in that language when already available. The source must be visible to the viewer.

An eligible external file must already be available for the same cut. Identify the source and show one synchronized layer only. The viewer must be able to select, adjust and disable the text without revealing a second layer. Evaluate timing against L3-L4.

| Observation on the reference MKV | Subtitle verdict |
| --- | --- |
| Embedded text meets all agreed checks. | Pass via embedded text. No external file is required. |
| Embedded text is inaccessible or not adjustable, and a matching external file meets all agreed checks. | Pass via the external file only. Retain the embedded track's separate result. |
| Neither route qualifies, or the evidence is insufficient. | No pass. Distinguish observed failure from an inconclusive measurement. |

A subtitle pass never compensates for failed audio switching. A local renderer needs readable cue times and text and a way to suppress duplicate native display. It cannot extract hidden tracks by assumption: the only extraction authorized is the reading of embedded text below (ASS and SSA in M4.1, SRT and WebVTT in M6). No third-party subtitle service, download integration or relay is authorized. A synthetic sidecar does not prove one exists for a personal title. The language-selection cases in L2 cannot replace the separate source checks in L1.

**Embedded ASS and SSA (M4.1).** On the C5, play a title whose requested embedded track is ASS, and compare it with a player that shows every line. The verdict needs all of these:

| Check on the C5 | Expected |
| --- | --- |
| Start of the video, before any jump | Text appears within a few seconds, and no line is shown twice. Note how long the start stays without text. |
| Ten consecutive spoken lines | All shown, once each and on time, by `intégré (Sofaly)`. |
| Offset, Off, back on | The offset moves the text. Off clears it without revealing the TV's text. |
| Jump forward, then back | The right lines resume near the new position. |
| Video during ten minutes of reading | No interruption caused by the subtitle requests, and the lines go on for the whole ten minutes. |
| Pause | No subtitle request while paused (checked on PC with the fake server). |
| Refused or unexpected answer | Reading stops and no further request is sent by itself. The lines already read are still shown, the TV's text stays off (`texte TV jamais activé`), and the notice leads to Réessayer and Retour. |
| Answer cut on the way | The lines go on, and `requêtes` in the diagnostic goes up by one. The video does not freeze when the reading continues. |
| A title whose embedded track is SRT (M6) | The checks above pass with `intégré (Sofaly)` and `texte TV jamais activé`, the text is as sharp as on an ASS title, and the three sizes differ. After a refusal, the TV takes over with a notice. |
| A title whose embedded track is PGS | `intégré (TV)` once its format is known, with every line shown. |

A refusal that correctly stops the reading is a safe result, not a subtitle pass: the lines not read yet are missing until the viewer chooses Réessayer.

**Owner-reported C5 results (25 December 2026).** On main `8cc6cc611fc9c27b32786e3a535fe1339df111c6`, CI run `51794225831.1`, version 0.3.0:

- On the usual embedded-SRT series, Sofaly drew the full dialogue as `intégré (Sofaly)` while the TV remained `texte TV jamais activé`. The two French tracks each showed their own text. During two minutes with forward and backward jumps, each line appeared once and in sync, and playback remained smooth. The text was sharp and size choices were visibly distinct.
- The owner reports subtitle style and positive/negative offset validated on the C5 for both Sofaly-drawn ASS and SRT.
- On an embedded French ASS episode, the diagnostic showed `intégré (Sofaly)`; the French subtitle choice remained selected after moving to the next episode (#180).
- PGS was not tested; the owner has no known PGS title. Refusal/fallback behavior for SRT and continuation after a cut answer were not part of these reported checks.

**Platform boundary.** [LG's webOS TV 25 format list](https://webostv.developer.lge.com/develop/specifications/video-audio-250#subtitle-format) and [developer forum clarification](https://forum.webostv.developer.lge.com/t/subtitles-and-native-player/27908) identify external WebVTT as the officially supported app subtitle format. Treat embedded access and local SRT handling as separate capabilities to investigate, not consequences of MKV video playback.

**M1 isolates capabilities; M4 repeats the complete journey.** Use an original two-minute MKV with H.264/AVC video and two distinct AAC-LC stereo voices. Supply French and English cues for **each** candidate source: embedded SubRip, external WebVTT and external SRT. Compare each source separately against no text. To qualify a route, switch both ways within that source; never combine results across sources. This is a fixture requirement, not a claim that every title has both languages.

Burn a media clock into the image. At 10, 20, ... 110 seconds, flash a number, speak it in each track's language and show two seconds of matching text with distinct language labels.

On PC, establish the inventory, cue schedule, media delivery and byte-range behavior. On C5, start with one audio track, add the second, then vary one factor at a time. MP4, HEVC, AC-3, E-AC-3, DTS, TrueHD and other text formats are comparison cases, not required substitutes or blanket support claims. Record format, profile, channels, output route and stage separately. Check the actual engine against [LG's engine table](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine); [listed formats](https://webostv.developer.lge.com/develop/specifications/video-audio-250) do not guarantee selectable tracks. Missing delivery evidence makes downstream decoding inconclusive. A negative M1 report can be useful without satisfying M4.

### L2. A request is not a result

**Confirmed missing language (D3).** Match audio and subtitles independently for this playback. Never overwrite either saved preference. If both languages are missing, apply both rules.

| Known inventory at startup | Owner-selected behavior |
| --- | --- |
| Preferred audio is absent and there is exactly one main audio track. | Start that track and notify the viewer of the fallback. |
| Preferred audio is absent and there are several main tracks, with exactly one clearly designated as the title's default. | Start that default main track and notify the viewer. Do not use list position or automatically choose commentary. |
| Preferred audio is absent and there are several main tracks without a single identifiable default. | Start the first main track marked default, otherwise the first main track, and notify the viewer that the preferred language was unavailable. Never automatically choose commentary. The viewer changes the track in the Audio panel (owner preference, #168). |
| The inventory is known and no source offers the requested subtitle language. | Keep subtitles off and notify the viewer. Do not substitute a different language or change the audio. An explicit Off preference is not a missing language. |

**Distinguish three states.** Only a complete, unambiguous inventory with no match establishes absence. An unreadable list, a pending load or ambiguous labels leave availability unknown. A file in the requested language for a different cut, or one that cannot be adjusted or disabled, is unsuitable. If it is the only match and no eligible source remains, keep text off and explain why the file cannot be used, not that the language is missing.

**Uncertain inventories.** Do not guess a language, start a random audio track or label a pending track as absent. If audio choices cannot be established, explain the limitation and offer Retry or Back before starting. If only text remains unverified, use a known eligible fallback under L1 when applicable; otherwise allow playback with a notice and a way to retry subtitles. Do not silently replace a later viewer choice. Distinguish a confirmed inability to read embedded text from a request that is still loading.

**Preferred language available only externally (D3/D6, choice 1).** If the viewer prefers French and the MKV has working, adjustable English subtitles only, start with the eligible French file without an extra click. Identify French and the external source. Do not report French as missing, display English alongside it, download a file, switch audio or change either saved preference.

**Selection checks.** Use synthetic variants on PC, then verify visible output and remote operation in the installed app on C5. Keep the same eligible French file available throughout. These variants test selection, not bilingual source qualification.

| At startup | Expected result |
| --- | --- |
| French requested; only English embedded | Select the external file automatically. Show French alone from its first scheduled cue, not just a menu label. Turning subtitles off clears the text without exposing English. |
| French requested; add a usable embedded French track | Select embedded French alone. Distinguish the two sources by their synthetic cue labels. |
| Off selected; either inventory | Show no text and do not enable the external file. |

**Missing-language checks.** With English audio preferred, a French-only title starts in French. If French is listed first but Spanish is the designated main default and English is absent, start in Spanish. Reorder the list and expect the same result. Keep matching subtitles in both cases. Separately, remove the requested subtitle language while keeping the preferred audio; expect no text and unchanged audio. On the next title offering both preferred languages, use both again. These variants do not replace the bilingual MKV checks in L1.

**Several main tracks without a clear default (D3, #168).** With English preferred and absent, offer French and Spanish main tracks with no default. Playback starts at once on the first main track with a notice; with conflicting defaults it starts on the first track marked default. Choosing Spanish in the Audio panel must yield Spanish alone for this playback. Keep the requested subtitles when available and use English again on the next title that offers it.

**Required evidence.** On PC, simulate the inventories and verify which track starts and the notice shown. On C5, establish in M1 whether the app can identify the main tracks and their defaults before playback. In M4, verify that the first audible voice is the one chosen and no other voice plays first. An unreadable inventory is not proof of a missing language. If the TV cannot expose enough information before playback, record the limitation and return for a decision rather than silently starting the first track.

**Track change confirmation (D3).** Start the 5-second wait when the app sends the audio or subtitle track change request, not when the panel opens or focus moves. If the current request is still unconfirmed at 5 seconds, stop waiting, report the change as unconfirmed and offer both **Retry** and **Back**. Silence is neither success nor an explicit rejection. A matching confirmation received in time ends the wait; it does not prove audible or visible output.

**Confirmation checks.** Simulate audio and subtitle requests separately on PC. Confirm the current request at 4 s: no timeout message. Withhold confirmation: verify the pending state just before 5 s, then the unconfirmed notice and access to both actions at 5 s. Use the following cases for U2-U3:

| Starting state | Action | Expected result |
| --- | --- | --- |
| Required audio choice before playback | Browse for 12 s, then press OK | No opening timeout while choosing. Only sending the request starts the 5 s wait. No voice plays before confirmation of the requested audio. |
| Inventory changes while choosing before playback | Remove one choice and add the preferred language | Show the current choices and preserve focus if its track remains. Do not start playback without OK, even if only one choice remains. |
| Required audio request still unconfirmed at 5 s | Wait, then choose Retry or Back in separate runs | Stay stopped, with no default voice. Retry sends the same choice with a fresh 5 s wait. Back cancels the start. An old reply cannot confirm a retry or launch a canceled title. |
| Requested track not yet identified on Retry | Announce another audio track first, or announce two tracks with the same identity | Wait for a match within the opening timeout. If the match is ambiguous, show the matching choices and require explicit selection without timing that choice. |
| In-play request still pending | Leave its panel open | At 5 s show Retry and Back in that panel, with Retry focused. |
| Same request, playback still active | Close its panel at 2 s and move to another control | At 5 s report the unconfirmed change without moving focus or reopening anything. Reopening the affected panel gives access to Retry and Back. |

On the C5, record the device response separately from the actual voice or visible cue. Do not use the absence of a scheduled subtitle cue as a timeout signal. If required audio cannot be confirmed before the first voice, record the limitation, not a successful start.

| Moment | Language controls and evidence (D3, DL5) |
| --- | --- |
| Save defaults | Home > Languages stores an explicit choice of audio language (French or English) and subtitle language (French, English or Off), never a track number. A language saved earlier from the wider pre-M5 list is still read and shown as-is until the viewer changes it. The screen says these are defaults only and how a title without them starts (D3): missing audio falls back to the title's main track, and missing subtitles stay off. Tracks can still be changed during playback. Back discards unsaved edits. A failed save retains the previous defaults and reports failure. Verify after an ordinary restart. |
| Change a track | Arrows move focus only. OK requests a change for this playback only. Distinguish requested, pending, device-reported and unknown states. For an explicit rejection, report it immediately and offer Retry and Back. Show a prior selection only if still confirmed. |
| Track list updates | While a track choice is focused, announce a readable track before it in the list. The new choice is available and focus stays on the same track. Identical track labels show the known languages and distinct choices even if the labels and language match. Confirming a manual audio switch clears the startup fallback notice. |
| Change twice or leave | If English then French is requested and replies arrive in reverse order, only the newest live request for that playback and track type counts. Closing an in-play panel does not cancel the submitted request. Superseding it or leaving playback retires it and its notice. If a late device change invalidates the displayed selection, clear the confirmation without accepting the expired request. An expired reply never authorizes a start, reopens a panel, steals focus or changes the next title. |
| Judge output | Record inventory, reported selection and actual speech or visible cue separately. Wrong, mixed or silent output fails the listening check on a verified setup, even if the selector looks right. The app is not presumed to recognize speech. A temporary fallback must not overwrite the saved preference. |

M4 requires distinct, operable choices and repeatable output, not a particular browser API. Missing device feedback stays unknown even when a listener confirms a switch. Conversely, inject an apparent success with unchanged speech on PC to demonstrate why a state transition cannot pass the listening check.

### L3. Follow playback first; guide corrections only when needed (D4)

**Normal v1 behavior.** A correctly timed, accessible track must work from its first scheduled cue without opening Timing. Follow the [media position](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/currentTime), not elapsed wall time. Do not advance text while playback is stalled. On resumption or a settled seek, use the actual position, not the requested target. Discard obsolete cues and never replay missed lines in a burst.

**Guided fallback for a constant offset.** Name the symptom: **Text too early** delays the text by the selected step; **Text too late** advances it. Offer 0.1 s and 0.5 s steps, a visible signed offset and Reset to zero. Change text timing only, not speech or picture. Preserve the adjustment across a seek on the same track. A different subtitle track starts at zero. If timing cannot be applied, say so rather than showing a successful change.

**Bounded correction (D4).** Keep the signed offset within **-5.0 to +5.0 seconds inclusive**. Stop at the nearest limit if a step would cross it. At the limit, pressing further in the same direction leaves both the value and the rendered timing unchanged. Never jump to the opposite limit. The reverse action and Reset remain available. This affects subtitle timing only, not the time allowed for a device response in L2. An error larger than the range is not corrected by reaching the limit.

**Correction lifetime.** Start at zero on a new playback, including a later reopening at a saved position. Within one playback, keep the correction on pause, a stall, a seek, an audio-only change or turning the same text track off and back on. Clear it when a different text track actually takes over, not when focus moves or a request is rejected. Never apply the previous track's correction to a new one. Default to the fine step (0.1 s) on a new playback.

No speech analysis or automatic rewriting of source timings in v1. Reconsider alignment in a later release only for demonstrated residual errors on readable tracks. [A webOS TV forum report](https://forum.webostv.developer.lge.com/t/issue-with-getbytefrequencydata-on-lg-webos-device/8089) cautions against assuming decoded audio access; it is not a C5 measurement.

For a cue starting at `s` and ending at `e` with offset `d`, its scheduled interval is **from `s + d` inclusive to `e + d` exclusive** in media time. Pausing freezes that clock. Re-evaluate the visible cue on adjustment, Off, re-enable, track readiness and every settled seek. A track becoming ready during a cue shows the full line for the remaining interval only. At or after the end, skip that cue. Never move its end to compensate for loading. Ignore late results for a disabled or superseded selection or a previous playback.

| Adjustment on the 80-82 s cue | First visible at | Cleared at |
| --- | ---: | ---: |
| -5.0 s | 75.0 s | 77.0 s |
| -0.5 s | 79.5 s | 81.5 s |
| -0.1 s | 79.9 s | 81.9 s |
| Zero or Reset | 80.0 s | 82.0 s |
| +0.1 s | 80.1 s | 82.1 s |
| +0.5 s | 80.5 s | 82.5 s |
| +5.0 s | 85.0 s | 87.0 s |

### L4. Demonstrate an effect, not just a setting

**Unassisted baseline.** First run the correctly timed fixture at zero offset through normal playback, pause, a controlled stall, resumption and both seek directions. Verify the first scheduled line and each subsequent expected cue at the positions actually played. Compare text, spoken number and visible clock independently. Needing a manual correction fails this baseline, even if the controls work. Test adjustments separately.

**Required audio round trips, one C5 run.** Start in French. Listen at the six markers below, changing only audio after the first and second spoken numbers in each group. Keep French text selected throughout the integrated M4 run. Record the actual spoken number and language at every marker, separately from the selector. Do not reload, reopen or combine recordings from different starts.

| Same playback | Media time | Expected voice or action |
| --- | --- | --- |
| Before the seek | 10, 20, 30 s | French, English, French |
| Seek | 35 s | Jump forward once by 10 s; check the landing near 45 s. |
| After the seek | 60, 70, 80 s | French, English, French |

One wrong, mixed or silent marker on a verified setup fails the run. If a marker could not be observed, repeat the whole sequence rather than filling in a gap from another run. The following comparisons do not replace it.

1. **Control:** play without seeking. At 10 s hear French with French text, cleared at 12 s. Change only audio before 20 s: hear English with French text. Repeat with languages reversed. Compare the same media positions in later runs.
2. **Forward:** in a fresh run at 15 s, explicitly select English audio and English text. Confirm both at 20 s and pause near 25 s. Make three separate 10 s jumps, waiting for each to settle. Confirm the paused image near 55 s. Resume. At 60 s hear and read English; change only audio for 70 s, then only text for 80 s. Expect French speech with English text, then both French. Reverse the languages in a separate run.
3. **Back and pause:** at 21 s with zero offset, jump to 31 s and back. Only the corresponding number should show on each settled frame. At 80.2 s while paused, apply +0.5 s: the cue disappears until media time reaches 80.5 s. Off must clear text without muting audio.
4. **Precision:** compare onset and clearance at 60, 80 and 100 s on uninterrupted playback and after forward and backward jumps with the same offset. For the backward run jump from 85 to 55 s in three settled steps before resuming. Include both signs and steps. Repeat a missed marker rather than interpolating.

**Diagnostic variants, not substitutes for the baseline.** Establish each synthetic schedule on PC, then compare the same inputs in the packaged app on C5. Record source, loading evidence, available timings and visible output separately. An empty interval alone does not prove absence or justify switching tracks.

| Change one factor | Expected evidence |
| --- | --- |
| First scheduled line at 60 s rather than 10 s | No earlier text is correct for this sparse variant. Missing the 10 s cue on the full track is not. |
| Request an external track at 9 s; make it ready at 11 s during the 10-12 s cue at zero offset | Show the current line at 11 s and clear it at 12 s, not 13 s. Repeat with Off and with a different track selected before 11 s. The late response must not show the old line, replace the new selection or steal focus. |
| Request an external track at 23 s; make it ready at 25 s, between cues | No stale 10 s or 20 s line. Show the 30 s line on schedule. A late-load variant cannot excuse missed lines on the normal fixture. |
| Fail a track load or withhold the inventory | Report a confirmed failure; keep an unknown inventory distinct from a missing language. A listed track with no output at a known due cue cannot pass. Record any eligible D6 fallback separately. |

**Guided correction.** Use four independent variants. Shift every cue on one track, leaving picture, speech and a second correctly timed track unchanged. Observe each variant at zero first. In a new run, apply one matching step before the first line. All four corrected lines must run from 10 to 12 s.

| Uncorrected first line | Symptom selected | Step | Displayed correction |
| --- | --- | ---: | ---: |
| 9.9-11.9 s | Text too early | 0.1 s | +0.1 s |
| 9.5-11.5 s | Text too early | 0.5 s | +0.5 s |
| 10.1-12.1 s | Text too late | 0.1 s | -0.1 s |
| 10.5-12.5 s | Text too late | 0.5 s | -0.5 s |

For each variant, seek from 15 to 25 s with the correction still applied. Check the nonzero value and the corrected 30-32 s line. Then switch directly to the second track before 40 s **without Reset, Off or restarting**. Expect zero on screen and its 40-42 s line at the same times as that track's unadjusted control. Test Reset separately on the first track with a nonzero correction: the value returns to zero and the original shifted timings return. Compare both edges to their respective zero controls using the 0.05 s tolerance below; a zero label alone cannot pass.

**Boundary checks, separate from the zero-offset baseline.** Use a single isolated 80-82 s cue so adjacent cues cannot be mistaken for it. On PC simulate the presses below; on C5 repeat with the remote and compare both visible edges to the clock. Use separate runs for each observation.

| Initial correction | Action | Expected correction and rendering |
| --- | --- | --- |
| +4.8 s | Text too early, step 0.5 s; repeat at the limit with each step size | +5.0 s throughout the repeats; cue at 85-87 s |
| -4.8 s | Text too late, step 0.5 s; repeat at the limit with each step size | -5.0 s throughout the repeats; cue at 75-77 s |
| Either limit | One 0.1 s step toward zero | +4.9 s or -4.9 s respectively; both edges move by 0.1 s toward the unshifted times |
| Either limit | Reset | 0.0 s; cue at 80-82 s |

For the lifetime checks, begin with a confirmed +0.5 s correction. Change only audio, then disable and re-enable the same text track. Expect 80.5-82.5 s after each change, no text while disabled, and 80-82 s on reopening the title before that cue. Repeat with a rejected switch: the unchanged track keeps its correction.

**Acceptance limits, not measurements.** For each onset and clearance, signed error = observed media time minus the expected time of that edge. Normally use `s + d` and `e + d`. A missed scheduled line in the unassisted baseline fails, even if it loaded late. On landing, check the active line immediately; do not score an onset skipped by the seek as an observed edge.

**Deliberately delayed load only.** Record the request and the time `r` at which the selected track becomes usable, independently of the first rendered frame. In this diagnostic only, if `r < e + d`, measure onset against the later of `s + d` and `r`, and clearance against `e + d`. For a request at 9 s, readiness at 11 s and a 10-12 s cue, seeing it from 11 to 12 s means 2 s of loading and zero error on both visible edges. Clearing at 13 s fails. If readiness cannot be established, the diagnostic is inconclusive. Keep it out of the normal drift, seek and adjustment comparisons.

| Independent check | Acceptance limit |
| --- | --- |
| Absolute timing | The magnitude of each edge error is at most 0.2 s. |
| Drift | Largest minus smallest signed error for the same edge across markers in a run is at most 0.1 s. |
| Change caused by a seek | For each marker and edge, the absolute difference between the post-seek error and the uninterrupted control error is at most 0.1 s. Match source, renderer, language and offset. Check both directions. |
| Audio against picture | The start of each spoken number is within 0.2 s of its flash, independent of subtitle offset. |

Example: a zero error in the control and a constant 0.15 s delay after a jump would pass the absolute and drift limits but fail the seek comparison. A fixed correction cannot cure growing drift.

Compare each adjusted edge against the same edge at zero. Also compare adjacent settings: use the difference between the two **bounded** offsets, not the nominal button step. For example, +4.8 to +5.0 s moves the cue by +0.2 s; a further outward press moves it by zero. Require movement in the correct direction for a nonzero difference and a tolerance of 0.05 s on the difference. No movement cannot pass a 0.1 s adjustment. Use a sufficiently precise view of the synthetic clock, picture, text and audio. If measurement uncertainty crosses a limit, that result is **inconclusive**, not a pass. Never relax a threshold after observing the result.

## 2. Sign in, find a title and survive a refresh (M2-M6)

### C1. First use and replacement (DL3, DL13)

On a blank start, focus the first required field. Use arrows and OK to edit the service address, account name and password, conceal private input, and keep candidate settings in memory. Focus the first missing or invalid field on submission. Back closes the keyboard first. From the form, Back discards the candidate and returns to a signed-out screen with Sign in focused or the prior working configuration. During verification, Back cancels that request and returns to the form before another press can discard it.

Use one of the six catalog actions only when its documented meaning confirms access. For the fake service, use a valid nonempty list known to be delivered only to the accepted synthetic account. Transport success, an empty list or ambiguous content cannot by themselves prove access or refusal. Without decisive evidence, show **Access not confirmed**, allow correction, retry or cancellation, and do not save. A separate verification operation would need an explicit scope decision. No provider behavior follows from the fixture.

**Account controls.** Make Account reachable from Home without a color key. Verifying access never grants consent to erase data.

| Situation | Required order | On cancellation or failure |
| --- | --- | --- |
| First sign-in, no configured account | Verify access, save successfully, then enter Home. | Remain signed out. Report a failed save; do not present the candidate as configured. |
| Replace an active account | Verify the candidate without changing the active account. Warn about loss of local data and obtain explicit confirmation. Save the new configuration successfully before switching accounts and clearing the old scope under R4. | Discard the attempted replacement. Keep the previous configuration, preferences, favorites and history intact. Report any failure; never expose a mixed or partially replaced account. |
| Forget | Warn, obtain explicit confirmation, clear the account and its local data, then return to sign-in. | Do not claim removal. Report a failed write. |

**Restart check.** Give synthetic accounts A and B an overlapping title reference. From A, separately cancel after verifying B, fail verification and fail the save after consent. Each time check A's data immediately and after ordinary relaunch. After a successful replacement, relaunch into B with no inherited records from A. A late reply to a canceled verification must change nothing.

Distinguish explicit refusal, unconfirmed access and unavailability. Wait at most 10 s per catalog request; let Back cancel sooner. Never retry in a loop. A failed replacement leaves the previous account intact. Refusal of the **active** session stops its playback and requests, hides its history and requires sign-in; it is not a command to erase data. Do not expose old state unless continuity of the account is established.

### C2. Six action contracts (DL1-DL2)

| Action | Minimum useful result | If incomplete |
| --- | --- | --- |
| `get_vod_categories` | Distinct movie category references | A neutral label for an unnamed category. Keep All reachable without categories. |
| `get_vod_streams` | A movie reference per usable entry; preserve memberships | Missing art or names get placeholders. A missing extension needs details before playback. |
| `get_vod_info` | A useful detail for the requested movie, such as synopsis, duration or extension | Reject a conflicting target. A failed detail alone does not disable an independently verified, unambiguous list target. |
| `get_series_categories` | Distinct series category references, separate from movies | Same All rule, independent of movie categories. |
| `get_series` | A series reference per usable entry | Never play a series reference as an episode. |
| `get_series_info` | Explicit season or episode collections for the requested series | Preserve explicitly empty seasons. Missing data means unknown. An episode needs its own reference and unambiguous season membership. |

Each section has **All**. Two titles without categories appear once each. A complete empty result means no titles in that scope. A partial or filtered result shows its limits and counts known omissions only; missing data is not zero. An all-invalid response is a failure. Retain the last good result separately. Retry targets the same item. No playback with an uncertain identity or unknown or conflicting format. Never guess a file type.

**External text discovery (M2).** Check movie and episode details independently with synthetic cases for a matching sidecar, an omitted field, a different cut and an unusable source. Absence of a field is not evidence that the provider supplies no text. Do not infer a match from a filename alone, seek a third-party service or persist a media address. If association with the correct title and cut cannot be established, the file is not eligible under L1.

### C3. Identity, navigation and playback have different lifetimes

- Scope content by account and kind. Preserve opaque references, including leading zeros. A movie or series follows its own reference; a season follows its series and unique season number, including zero. An episode follows its **series and episode reference**, not its displayed number, title, poster slot or season. Merge compatible duplicates. Quarantine conflicting assignments or suspected reference reuse: no automatic start, resume or history transfer.
- Only the latest live catalog request for a scope may update UI, errors or cache. Discard late successes and failures after Back, cancellation, timeout, supersession or account change. A partial omission or loss of category membership is not removal from the catalog.
- **Removal during playback:** a still-valid full refresh begun before playback may confirm retirement. Let the current media continue if access is still valid. Detach its history, invalidate stale detail and prevent a final save from recreating a playable entry. Announce removal on return. A revoked account is a different case (C1).
- On return, follow the item's identity within the originating list and restore the viewport. If absent, explain and focus the old rank or the last survivor; if empty, return to the parent control. Stop at the nearest surviving level if a parent vanished. A neighbor gets **focus only**. A confirmed move may preserve history without forcing a move to another category.

**Owner-reported diagnostic checks on the C5 (25 December 2026).** On main `8cc6cc611fc9c27b32786e3a535fe1339df111c6`, CI run `51794225831.1`, version 0.3.0, the Diagnostic menu entry opened; Verify again completed; and Back returned from the diagnostic. With the server reachable, it showed the active account state, app version/build, catalog refresh date and storage sizes. With Wi-Fi off, it showed Unreachable without a popup. The owner marks diagnostic C1-C3 as passed. Diagnostic C4 (newer-version notice) and C5 (other interface language) were not tested.

### C4. Large and stale catalogs

Use full lists when available, paged display, details on demand, same-account cache first and refresh on request or after 24 hours when not playing. Treat future or unreadable dates as stale. State coverage and age, including offline; no offline playback promise. A category-only response cannot establish a complete search.

Movies and Series each offer Search in their menu, and so does Home. Search from a section filters only the loaded section; Search from Home filters movies and series together, showing a Films row then a Séries row, each only when it has results, and each as soon as its list is read. Search matches any part of a title, ignoring case, accents and leading provider tags such as `|FR|`, `[4K]` or `FR -`, and sends no request while typing. Title starts come first, then word starts, then matches inside a word; displayed names keep their tags. Results show as one row of posters, like a Home row, each title named once under its poster, with the focused result's position below. When the unfiltered list has no searchable titles but category references exist, use those category lists as a fallback and disclose that complete coverage is unconfirmed. A conflicting reference in one category must not reappear through another. Verify a known result from a category-only synthetic response, open its detail with OK and return to it with Back. After retrying a failed load in Search, return to the section and reopen Search; both should use the refreshed list and report its current coverage.

**Catalog budgets.** On the 3,001-title fixture, show a usable first grid within 2 s of receiving the list; for each of 20 discrete arrow presses crossing a page boundary, show the correct next focus within 0.2 s for already loaded data. Keep at most 2 MiB of disposable catalog data measured as serialized UTF-8, excluding personal state; do not persist artwork bytes. These are targets, not claims about LG capacity. Check on PC and C5 separately. Under pressure evict cache before personal records, use memory if needed and disclose reduced coverage. Verify all 3,001 identities once in All, reorder and return. In M4, let an already pending refresh finish during playback (C3); expect no focus change or playback interruption.

## 3. Use the remote and go back exactly once (M3-M6)

**U1. Layout (D1).** French interface. Keep one visible focus whenever controls are shown. Use the following initial targets on a fresh visit; C3 governs restoration. No wrapping.

| Surface | Initial focus | Directional keys and OK |
| --- | --- | --- |
| Home | The first poster of the first row once the lists load, or the notice's Retry above the rows when a section failed; Cancel while loading | Down and Up move between rows; Left/Right moves along a row, which keeps its own position, and Left of its first poster opens the menu on Accueil. OK opens a title's detail; a row's last tile (Tout voir) opens its section on that category with focus on the first poster. The menu reaches Movies, Series, Account (C1) and Languages (R2). |
| Account | Replace | Up/Down moves between Replace and Forget. OK on Replace opens the form; only successful verification leads to the loss warning. Forget goes directly to its warning. Focus Cancel at either warning. Back never confirms a purge. Return to Account on Home after cancellation. |
| Section menu and posters | All in the open menu, then the first poster when applied | In the menu, Up/Down moves through its entries and categories; OK applies a category or opens an entry; Right restores the last focused poster. In the grid, Left/Right moves within a row and Up/Down by row; Left of the first column returns to the applied category in the menu. OK opens a poster. |
| Movie detail | Play when safe, otherwise Retry if recoverable or Return | OK activates that action. Up reaches the favorite action in M6, Down restores the primary action. |
| Series and episodes | First season, or Return if there are none | Left/Right chooses a season, OK applies it and focuses its first or last visited episode. Up/Down moves between episodes; Up from the first restores the applied season. Down from it re-enters the list. OK on an episode requests that episode only. |
| Languages (M4, sheet since M5) | Audio default | Up/Down moves between Audio, Subtitles and Save; Left/Right do nothing. OK on a default opens a sheet of values on the current one: OK picks a draft value and returns to that row, Back closes the sheet unchanged. Only OK on Save commits the drafts and returns to Languages on Home; on failure stay at Save. |

With an explicitly empty category, keep focus on it in the menu and explain; with an empty season, keep focus on its strip. Six columns, two full rows. Preserve the preferred column across a short row until a horizontal move. In a 19-title grid, from item 1 go Down, Down, Right, Right: reach 15, then Down to 19 and Up to 15. With the five-column alternative the first sequence ends at 13, not 15.

At 1920 x 1080, keep the closed menu in the left 176 px and reserve 48 px at the top, 128 for the header, two 392 px rows including labels and outlines, a 16 px gap and 104 for the footer. Keep tiles to one truncated line, which names the focused title once; the footer gives its position, and detail exposes the full title without hiding the primary action. Use a visible outline and keep labels readable over any artwork; distinguish active from focused by more than color. In M3 check long names, missing artwork and bright backgrounds. In M4 also check two-line subtitles above the transport and beside the open panel. A native overlay collision is a failed M4 layout check. Verify from about three meters on the C5, not from a desktop screenshot.

**U2. Ordered Back behavior (D2).** Consume one physical press at the top layer only. Never let a completion reopen a dismissed layer or steal focus. When loading replaces a screen, focus Cancel, not a placeholder. A recoverable error offers Retry for the same target; an unrecoverable one offers Return.

| Current surface | One Back press |
| --- | --- |
| Pre-play audio choice, pending request or inline failure (L2) | Cancel the pending start and restore the invoking action, or Replay/Return for R3. Do not start playback, change progress or let a late response launch the title. |
| Next-episode countdown or start/resume choice (R3) | Cancel the transition once. Restore Replay/Return with Return focused. Do not restart the countdown. |
| In-play track message, then track panel | Dismiss the focused message to the list. Back from the list closes only the panel. A passive notice outside it does not intercept Back. |
| Keyboard, dialog or other player panel | Close that layer to its invoking field, safe action or button. A confirmation dialog never accepts by Back. |
| Controls visible | Drop a pending jump target first; otherwise hide controls and let the video own input. |
| Opening, bare video, terminal player error or Replay/Return | Cancel or stop once; restore Play or the exact episode using C3, or the originating Continue entry per R2. Ignore obsolete media events. |
| Episode list, then season strip | First restore the applied season; a separate press returns to the invoking series poster. |
| Movie detail, grid, section menu | Return one level: poster, then the applied category in the menu, then Home on the original entry or poster. Search, Favorites and Continue keep their own origin (R2). |
| Home menu | Close the menu onto Home's focused row. |
| Home row below the first | Return to the first line; every row keeps its position. |
| Home's first line or signed-out root | Return to platform exit behavior. Confirm on C5. M0's single screen is already a root. |

**U3. Playback controls.** OK on bare video reveals the controls focused on Play/Pause without changing playback. The controls are a Play/Pause pictogram (two bars while playing, a triangle while paused) on the left and Audio and Subtitles on the right edge, above a timeline. The Subtitles panel ends with Timing, Size and Background, before Back. Timing and Size open their own panel, and Back from either returns to its entry; OK on Background turns it on or off without leaving the entry. Size and Background apply at once, to every title, and survive a restart; a failed save says so and keeps the change for this playback. Left/Right moves between buttons, Up/Down between the buttons and the timeline, and OK activates. Left/Right on bare video or on the timeline prepares a jump (below). While playing, the controls hide after 5 s without a press; paused, they stay. Unless a request needs attention below, a track panel starts on the current choice if selectable, otherwise the first selectable option. Up/Down moves focus. OK requests a change; use L2 for confirmation, Retry and Back.

**Pre-play controls (L2).** Focus the first selectable main track without marking it as active. Up/Down moves focus only. OK submits the choice for this playback. Suspend the opening timeout while waiting for a human decision, track confirmation or a retry decision. Only the 5 s track timer runs after submission. On timeout or rejection, keep the start blocked and show the corresponding reason inline, with Retry focused and Back available. Back cancels as in U2. Resume the opening timer only when opening actually continues.

**In-play feedback (L2).** At timeout or explicit rejection, focus Retry only if the requesting panel is still on top. Otherwise show a non-interactive notice naming the outcome, the affected panel and its Retry/Back actions. Do not reopen it, interrupt another panel or move focus. The viewer can return via the control row to Audio or Subtitles; show the outstanding message there with Retry focused. Up/Down chooses Retry or Back. Retry resubmits only the current choice for this playback. Back from the focused message restores the list without resubmitting. Never treat a late reply as confirmation of a newer request.

**Empty-panel navigation.** If no option is selectable, explain why and focus a visible Retry for a recoverable error, otherwise Return. For a loading screen use Cancel as in U2. Back closes only the panel and restores its invoking control. A late result must not commit a track or reopen the panel.

**Timing navigation.** Open on the adjustment row without changing anything. Label both actions by symptom in the French UI, not just by sign. Left (Text too late) advances text; Right (Text too early) delays it. Keep the resulting value visible. From this row, Up goes to Step and Down goes to Reset. Down from Step or Up from Reset returns to the adjustment row. Vertical navigation never changes the step or offset. OK on Step toggles the step; OK on Reset clears the correction. Verify both round trips with a nonzero value. Back from any row closes only the panel and restores the Timing button. Check from the sofa that the subtitle and focus remain visible.

Shortcuts from bare video: red Audio, green Subtitles, yellow Timing (closing it leaves focus on Subtitles), blue controls. A panel shortcut also reveals the row beneath it. Example: red, then Back restores the Audio button; a second Back hides the row; only a third stops playback. All shortcuts have an ordinary-key alternative. Verify actual key delivery separately.

Each press moves a jump target by 10 s, clamped to seekable limits; a held key moves it 30 s, then 60 s per repeat, and a turn the other way starts again at 10 s. Show the target and its distance on the timeline. Seek once, 600 ms after the presses stop (where the TV reports key releases, not before the held key is released) or at once on OK on the timeline, never continuously; presses that cancel out do not seek, and presses during a seek move the next target, which waits for that seek to land. Back drops a pending target. A jump back pressed just before the natural end plays from its target instead of ending. Preserve pause and validate against the actual picture. Unavailable seeking must be clear. After 10 s without progress during active opening, buffering or seeking, offer Retry or Back rather than assuming success. Exclude the pre-play waits described above. At natural end in M4 offer Replay or Return, initially Return; M6 adds R3. No inferred completion just because a target was near the end.

**U4. Two journeys.** OK on a poster opens detail. Open movie 15, activate Play, return to Play then to the same poster and rows. From Series choose poster 2, season 2, episode 2; only OK on the episode requests playback. Return to the same episode, season and poster. Repeat with a late reply, a namesake, a removed parent and an explicitly empty season. M3 stops at a clearly marked simulated playback target. M4 requires matching moving footage and L1-L4.

## 4. Resume, find favorites and continue a series (M4, M6)

**R1. Resume (D5, DL6).** Offer Resume and Start over for a confirmed position of at least 30 s and strictly below 95% of known duration. With unknown duration, use the lower bound and a confirmed end event. A short item with no eligible interval has no resume offer. On a 120 s sample, 29 s and 114 s are outside, 30 s and 113 s are inside. Being near the end never triggers the next episode by itself. Confirm the start or resume choice before any required L2 audio choice; canceling either must not advance or erase progress.

Save only confirmed progress for the right identity, at most 15 s of normal media progression apart, plus settled seeks, pause, exit and signaled suspension. Avoid overwriting a good position with opening zero or an attempted seek. On restart, revalidate identity, duration and seekability. Resume within 2 s of the saved point on the visible clock. On changed duration without verified continuity, invalid position, unsupported seek or failed landing, explain and offer **Start over or Back**. Do not silently play from zero. Preserve the old point until new progress is confirmed. Remove a finished item from Continue.

**R2. Home entries and return (DL8-DL10).** Since M5 the entries live in the left menu: Movies, Series, Account and Languages on Home, plus Search in each section's menu, which searches that section, and Search on Home, which searches movies and series together. Continue and Favorites are Home rows shown first and only when they hold titles (M6). The Home menu also has History and Favorites screens (M6): each shows a Films row and a Séries row, most recent first, and OK opens the detail. In History, OK offers Open details or Remove from History; removal asks for confirmation with Cancel focused, drops a movie or every episode of a series from the history, so the title leaves Continue and loses its resume point, and leaves favorites unchanged. Clear all does the same for every title after its own confirmation. Back closes the screen and focuses its menu entry. Preserve the initiating entry, row and poster while visiting a child. Back from a child restores its own Home entry or poster. M4 Search matches the start of movie and series titles from the existing catalog and opens their existing detail screens.

| Entry | Actions and exit |
| --- | --- |
| Continue | Show eligible movies and exact episodes by recency and identify unavailable history separately. Show each series once, at its most recent episode; after a finished episode, show the successor found in fresh series details, starting from 0, and remove the series only after its confirmed last episode. Select a valid item to reach R1; the prompt also offers the title's detail (Voir la fiche), which replaces it, and a successor's prompt offers Play from the start and the detail. Back cancels the choice without playing. A thin terracotta bar shows the watched share of each resume point on its tile. After playback, restore the originating entry by identity. If completion removed it, focus the same rank or the last survivor; if empty, focus Return. Never launch the neighbor. |
| Favorites | From Play or the season strip, Up reaches the favorite action, OK toggles it and Down restores the prior control. A repeated add creates one entry. On return after removal in Favorites use the next surviving rank, then the preceding one; when empty, focus Return. |
| Search | Use the remote keyboard, whose Clear all key empties the query at once, and match any part of local movie and series titles, ignoring case, accents and leading provider tags, with title starts first. Show coverage, stale results and empty results distinctly. Back from detail restores the result and position. Back closes an open keyboard first; leaving Search clears the query. Never persist it. |

From Search, add and remove a favorite, return to the same result and exit. Restart: no stored search, no duplicate favorite. A failed save reports the error without presenting the change as durable.

**R3. Next episode.** At actual episode end, use fresh complete series data only. Use numeric order, excluding specials from autoplay: next in season, then first in the next confirmed nonempty season. Skip only explicitly empty seasons. Stop on a numbering gap, stale or ambiguous metadata, missing first episode, unavailable successor or series end. Do not bypass an unplayable episode. Identify the exact successor and check its history, not just its presence in Continue.

**Owner-reported C5 result (25 December 2026, #180).** After moving to the next episode from an embedded French ASS episode, the French subtitle choice remained selected.

| Successor state | Required transition | Example on a 120 s episode |
| --- | --- | --- |
| Eligible and not previously started in the current account's known history | Announce it with a 10 s countdown and Cancel focused. Only this branch can start automatically. | No prior progress. OK on Cancel or Back prevents launch even after 10 s. |
| Already started, eligible under R1 | No countdown. Wait for an explicit Resume or Start over choice. | At 30 or 113 s, waiting longer than 10 s never starts playback. |
| Already started, not eligible for resume | No countdown. Offer Start over or Back. Never silently start from zero. | At 29 or 114 s, Back preserves the stored position. |
| History or identity uncertain | No countdown or launch. Explain the uncertainty and offer Return. | An unreadable record is not a new episode. |

At expiry or after an explicit start/resume choice, recheck eligibility, account, series, episode and saved progress. If L2 requires an audio choice, wait without a countdown and require its confirmation. Recheck the same conditions immediately before launch, including after a retry. If anything relevant changed, cancel rather than substituting another episode or overwriting new progress. Launch at most once.

OK on Cancel during the countdown or Back during any pending transition, including the audio choice, restores Replay/Return with Return focused. Preserve the successor's progress and do not restart the countdown. Repeat with a changed successor during the audio choice and with new progress during the countdown. Neither cancellation, loss of foreground nor a stale reply may cause a delayed launch. After a transition, restore the episode actually played in its series when applicable. A launch from Continue returns to that original list under R2.

**R4. What survives (DL4, DL7, DL12).** Keep account settings, language intent, progress and favorites on that TV only, separate from disposable cache. Local storage is not a vault. Do not expire personal records based on age while the same account remains configured. Apply the loss warning and consent rules in C1. Purge the old scope only on successful replacement or explicit removal, never on verification alone, cancellation or a failed save. A network failure is not a reason to purge. Isolate corrupt records, retain unrelated valid ones and report failed writes without claiming success.

**Ordinary close and relaunch:** with the same synthetic account and confirmed saves, recover the language defaults in M4, then also the exact favorites and eligible progress in M6. Exercise an episode and a movie separately. Lost state here fails persistence, even if the app safely shows sign-in.

**Update or removal:** warn beforehand that [LG documents local storage loss](https://webostv.developer.lge.com/faq/web-storage-local-storage-data-removal-app-removal-or-uninstallation). Provide a safe blank start rather than a restoration guarantee. With no state, show C1 without guessing the cause. Compare only authorized update and reinstall scenarios separately using synthetic markers. Restoring access does not prove history was restored.

## 5. Trace the package and keep it available (M0, M7)

V1 and V2 below are case identifiers, not product release numbers.

**V1. Delivery.** Distinguish the PC's pairing tools from the project toolchain. Qualify one maintained Node.js LTS compatible with the chosen Vite and webOS CLI releases on Windows and CI. A clean locked install must pass lint, type checks, unit tests, build and packaging without unsupported-engine warnings. Keep the browser target provisional until M1. Retain the agreed TypeScript, native DOM, Vite, Vitest, ESLint and Prettier stack.

On pull requests and pushes to main, CI uses least privilege, no TV and no private service. Verify the packaged entry, relative assets, original icons, metadata, `com.mohcineyahia.sofaly` and matching version. Keep dependency updates grouped separately. The first installation requires the intended green main revision, run attempt and its single CI-produced package. Compare the archive digest against archive bytes and the run-recorded SHA-256 of the raw package against the extracted file. Recover a missing or mismatched delivery; do not substitute a local build.

On C5 close any previous instance, confirm installation of that unchanged package, then launch the same app ID afresh without a development server. A matching version might also belong to an older installation. Show a non-private build mark beside the version (CI run and attempt, linked to the checked-out revision). Compare it with the verified delivery. A mismatch fails identity; ambiguous provenance stays inconclusive. Do not uninstall to resolve ambiguity.

Check the launcher, icon, title, visible version, readable "Hello Sofaly", focus and Back/Exit. Keep only a sanitized image of the application. Separately require history and collaboration-content review for secrets, owner-controlled visibility change and verification of the planned branch and repository protections. A working screen cannot authorize public release or merging.

**Owner-reported release installation (25 December 2026).** PASS for the observed v1.0.0 release path on the C5: tag `v1.0.0` points to `39c3f648af0fba101f76c13017d802ac069c1ff4`; the `.ipk` SHA-256 is `e7eccfbd6832d95793a5bcdb6d301e58781bcda62541ee73d33a562c8a234783`, and its attestation was verified. From a temporary copy, the owner ran `npm ci`, `install:release` and `launch:tv` without uninstalling. Version 1.0.0 was visible, Home opened, the account was retained and one video started. The owner was guided step by step; this is not evidence of an unassisted install or a pass for unobserved V1 checks.

**V2. Continuity.** Use the actual Developer Mode counter, not a fixed session duration. [LG documents](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app) expiry-related disablement after reboot and a separate offline reboot limit. Disablement removes Developer Mode apps. Never force expiry or repeated offline restarts. Restore mode, check pairing and reinstall a traceable package if needed; apply R4.

No automated method is assumed supported or permitted. Establish a manual extension baseline while online, then evaluate only an explicitly authorized method. Keep a safety margin of at least 72 hours and strictly more than the expected outage plus recovery time; if the available session cannot support it, notify the owner and retain manual maintenance. No automatic device wake or outside service by default.

| Independent M7 proof | Success | What does not count |
| --- | --- | --- |
| Unattended renewal | Independently observable counter increase, mode still active and app still launchable; record standby and recovery limitations. | Command success alone, unreadable or saturated counter, or no need to renew. |
| Continuous normal use | One calendar month from the local start to the same time next month (last day if absent), with continued access and no owner maintenance. | One extension, missing observations or manual rescue. Rescue protects access but interrupts the trial. |

These remain the original V2 exit proofs. M7's issue-delivery scope was closed on 2026-12-25, but neither V2 proof was reported complete. Both remain deferred and unverified; closing M7 is not a V2 pass.

## Evidence and review trace

**E1. Privacy (all milestones, DL11).** Tests, CI and demonstrations use only the fake service, synthetic data, original media and controlled assets. Never include private connection values, network addresses, keys, personal activity or raw errors in logs, captures, tickets, commits, diagnostics or the Library. Never save stream addresses. Treat provider strings as text. Reject unsafe artwork, redirect and subtitle sources. With synthetic markers in inputs, metadata, failed requests and media errors, check for leaks outside the intended private input and settings, including cache, screenshots and incidental requests. No unplanned requests. Diagnostics, if needed, contain only action category, result and counts.

**E2. Evidence ladder.** On PC use a 1920 x 1080 viewport, arrows, Enter and Escape without a mouse. Retain a sanitized capture or video of each critical journey with the fixture ID, steps, expected and actual result and limitations. Clearly label simulated events. An optional LG simulator adds evidence, not device approval. On the C5 use the same synthetic inputs, the real remote and the installed package. Record each observable separately as not run, pass, fail, blocked or inconclusive. Inaccessible dependent stages never inherit a pass. If the approved minimum fails, return to the owner rather than silently changing the criterion.

**Decision points for unknowns.** These are future protocols, not results or permission to begin work.

| Uncertainty | Evidence required to continue | If missing or negative |
| --- | --- | --- |
| Runtime, media delivery and track controls (M1, M4) | Record actual runtime, compare the same direct sample on PC and C5, establish byte ranges, observable inventory and separately adjustable text sources. Probe both audio round trips in M1. In M4 hear both in one C5 playback with text, as in L4. | Isolate delivery from decoding. Check an eligible external file for text only. A PC simulation or menu label cannot pass the listening check. If no route meets L1, report the limitation; no automatic relay or reduction in scope. |
| Catalog and storage (M2-M6) | Compare C1-C4 outcomes for the six synthetic actions; on C5 repeat the large-grid, storage-pressure and ordinary restart cases. | Do not validate an ambiguous account or infer a complete list. Drop disposable cache first; a lost personal save is still a failed check. |
| Keys and readability (M3-M4) | Complete both U4 journeys from the sofa, including Back, focus recovery and a two-line cue beside open controls. | Use ordinary-key equivalents for unavailable shortcuts. If the six-column layout fails, compare five and seek a layout decision; do not mark the original as passing. |
| Update and continuity (M0, M6-M7) | Link the launched build to the verified package. Observe storage separately before and after an authorized update; collect both V2 proofs. | Do not guess the installed build or force expiry. Restore access manually when needed; the uninterrupted trial has not passed. |

| Milestone | Required evidence beyond the initial specification |
| --- | --- |
| M0 | V1: reproducible delivery, verified package to fresh launch, actual first screen, separate publication and protection checks. |
| M1 | L1-L4 and U3 probes: report runtime, format, direct access, audio, subtitle availability vs timing, remote and limitations per sample. |
| M2 | C1-C4 data rules, E1: all six actions with minimal, partial, invalid, empty, delayed, canceled and refused responses. |
| M3 | C1-C4 browsing, U1-U2 and U4: both journeys, single-layer Back, visible focus and exact simulated targets, including on C5. No player controls required yet. |
| M4 | L1-L4, U1-U4, R4: direct MKV, both audible round trips in one playback, unassisted timing and guided correction scored separately, independent source results, controls, subtitle layout and saved defaults after ordinary restart. |
| M4.1 | L1, embedded ASS and SSA: every line on the C5, also after a jump; no yellow band during playback. |
| M5 | U1-U4 on the new interface: owner validation and smooth motion on the C5. |
| M6 | C1, C3-C4, R1-R4: restore favorites and progress after ordinary restart; check replacement, search, new vs started successors, cancellation and update loss separately. |
| M7 | Original V2 and R4: separately demonstrate renewal, an uninterrupted month and safe recovery. The renewal and month-long V2 proofs remain deferred and unverified at the issue-scope closure on 2026-12-25; do not record them as passing. |

**Independent review crosswalk.** These references locate the criteria addressing the initial findings. They do not certify the application.

| Finding | Relevant cases | Finding | Relevant cases |
| --- | --- | --- | --- |
| 1. First sign-in | C1, U2 | 8. M6 journeys | R2-R3 |
| 2. No categories | C2 | 9. Reported vs heard | L1-L2 |
| 3. Layout and long titles | U1 | 10. Timing and drift | L3-L4 |
| 4. One Back action | U2-U3 | 11. Required combination | L1 |
| 5. Identity vs focus | C3, R1 | 12. Empty storage | R4, V2 |
| 6. Removal during playback | C3 | 13. Evidence leakage | E1-E2 |
| 7. Invalid resume | R1 | 14. Delivery vs continuity | V1-V2 |
