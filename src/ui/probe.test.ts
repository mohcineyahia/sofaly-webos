// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";
import type { Report } from "../player/report";
import { renderReport, sendReport } from "./probe";

const report: Report = {
  schema: 1,
  app: "0.3.0",
  finishedAt: "2026-01-01T00:00:00.000Z",
  environment: {
    userAgent: "synthetic",
    chromium: "120.0.0.0",
    webos: "11.0.0",
    screen: "1920x1080 @1",
  },
  features: { audioTracks: true, MediaSource: true },
  mime: [
    {
      label: "AAC",
      type: "audio/mp4",
      canPlayType: "probably",
      mediaSource: true,
    },
    { label: "DTS", type: "audio/mp4", canPlayType: "", mediaSource: false },
  ],
  clips: [
    {
      id: "mkv-tracks",
      label: "MKV AAC FR + AC3 EN + SRT/ASS",
      file: "tracks.mkv",
      metadata: true,
      plays: true,
      audioTracks: [
        { language: "fre", label: "Français", kind: "main", active: true },
        { language: "eng", label: "English", kind: "", active: false },
      ],
      textTracks: [],
      audioBytes: 0,
    },
    {
      id: "mkv-dts",
      label: "MKV audio DTS",
      file: "audio-dts.mkv",
      metadata: false,
      plays: false,
      error: "MediaError 4",
      audioTracks: null,
    },
  ],
  externalVtt: [
    { step: "WebVTT externe FR", ok: true, detail: "load, 3 réplique(s)" },
  ],
  switching: {
    "mkv-tracks": [
      { step: "après seek : FR", ok: false, detail: "sélection refusée" },
    ],
  },
};

test("renders a simulated report as French tables", () => {
  const view = renderReport(report);
  const text = view.textContent ?? "";
  expect([...view.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([
    "Environnement",
    "Lecture des clips",
    "Changement de piste (mkv-tracks)",
    "WebVTT externe",
    "Formats annoncés",
  ]);
  expect(text).toContain("fre*, eng");
  expect(text).toContain("MediaError 4");
  expect(text).toContain("Probable");
  expect(text).toContain("non observé");
  expect(view.querySelectorAll("td.ko").length).toBeGreaterThan(0);
});

test("posts the report as plain text and reports failures", async () => {
  const post = vi.fn().mockResolvedValue({ ok: true });
  await expect(sendReport("http://192.0.2.10/r", report, post)).resolves.toBe(
    true,
  );
  const [, init] = post.mock.calls[0];
  expect(init.headers).toEqual({ "Content-Type": "text/plain" });
  expect(JSON.parse(init.body).schema).toBe(1);

  const failing = vi.fn().mockRejectedValue(new TypeError("network"));
  await expect(
    sendReport("http://192.0.2.10/r", report, failing),
  ).resolves.toBe(false);
});
