import { runProbe } from "../player/probe";
import {
  summarize,
  type Report,
  type Step,
  type TrackInfo,
} from "../player/report";
import { isBack } from "./keys";

const PLAY_TYPE: Record<string, string> = {
  probably: "Probable",
  maybe: "Possible",
  "": "Non",
};

const yesNo = (value: boolean | null | undefined) =>
  value === null || value === undefined ? "Inconnu" : value ? "Oui" : "Non";

function cell(tag: "td" | "th", text: string, state?: boolean | null) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (state === true) element.className = "ok";
  if (state === false) element.className = "ko";
  return element;
}

function table(
  title: string,
  head: string[],
  rows: Array<Array<[string, boolean | null] | string>>,
) {
  const section = document.createElement("section");
  const heading = document.createElement("h2");
  heading.textContent = title;
  const grid = document.createElement("table");
  const headRow = document.createElement("tr");
  headRow.append(...head.map((text) => cell("th", text)));
  grid.append(headRow);
  for (const row of rows) {
    const line = document.createElement("tr");
    line.append(
      ...row.map((value) =>
        typeof value === "string"
          ? cell("td", value)
          : cell("td", value[0], value[1]),
      ),
    );
    grid.append(line);
  }
  section.append(heading, grid);
  return section;
}

const tracks = (list: TrackInfo[] | null | undefined) =>
  list === null
    ? "API absente"
    : !list || list.length === 0
      ? "aucune"
      : list
          .map((track) => `${track.language || "?"}${track.active ? "*" : ""}`)
          .join(", ");

const steps = (list: Step[]) =>
  list.map((step): Array<[string, boolean | null] | string> => [
    step.step,
    [step.ok ? "Oui" : "Non", step.ok],
    step.detail,
  ]);

// Renders a finished report as French tables. Pure DOM, so it is tested with simulated reports.
export function renderReport(report: Report): HTMLElement {
  const container = document.createElement("div");
  container.className = "report";
  const env = report.environment;
  container.append(
    table(
      "Environnement",
      ["Élément", "Valeur"],
      [
        ["Chromium", env.chromium ?? "inconnu"],
        ["webOS", env.webos ?? "inconnu"],
        ["Écran", env.screen],
        ...Object.entries(report.features).map(
          ([name, value]): Array<[string, boolean | null] | string> => [
            name,
            [yesNo(value), value],
          ],
        ),
      ],
    ),
    table(
      "Lecture des clips",
      [
        "Clip",
        "Lecture",
        "Audio décodé",
        "Pistes audio",
        "Sous-titres",
        "Erreur",
      ],
      report.clips.map((clip) => [
        clip.label,
        [yesNo(clip.plays), clip.plays],
        // A zero counter is inconclusive: the TV may decode outside Chromium.
        clip.audioBytes === undefined
          ? "Inconnu"
          : clip.audioBytes > 0
            ? ["Oui", true]
            : "non observé",
        tracks(clip.audioTracks),
        tracks(clip.textTracks),
        clip.error ?? "",
      ]),
    ),
  );
  for (const [id, list] of Object.entries(report.switching)) {
    container.append(
      table(
        `Changement de piste (${id})`,
        ["Étape", "Réussi", "Détail"],
        steps(list),
      ),
    );
  }
  container.append(
    table(
      "WebVTT externe",
      ["Étape", "Réussi", "Détail"],
      steps(report.externalVtt),
    ),
    table(
      "Formats annoncés",
      ["Format", "canPlayType", "MediaSource"],
      report.mime.map((mime) => [
        mime.label,
        [
          PLAY_TYPE[mime.canPlayType] ?? mime.canPlayType,
          mime.canPlayType !== "",
        ],
        [yesNo(mime.mediaSource), mime.mediaSource],
      ]),
    ),
  );
  return container;
}

export async function sendReport(
  url: string,
  report: Report,
  post: typeof fetch = fetch,
): Promise<boolean> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10000);
  try {
    // text/plain keeps the request "simple", so no CORS preflight is needed.
    const response = await post(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify(report),
      signal: abort.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Opens the probe screen. Back cancels the run: playback stops and no report is sent. The
// collector is read when the run ends, so a relaunch with a new address is honoured.
export function showProbe(
  root: HTMLElement,
  options: {
    version: string;
    collector: () => string | null;
    onBack: () => void;
  },
): Promise<Report | null> {
  root.className = "probe";
  const title = document.createElement("h1");
  title.textContent = "Capacités du téléviseur";
  const status = document.createElement("p");
  status.className = "status";
  const preview = document.createElement("div");
  preview.className = "preview";
  const results = document.createElement("div");
  results.className = "results";
  results.tabIndex = 0;
  root.replaceChildren(title, status, preview, results);
  results.focus();

  const cancel = { cancelled: false };
  const onKey = (event: KeyboardEvent) => {
    if (isBack(event)) {
      event.preventDefault();
      cancel.cancelled = true;
      document.removeEventListener("keydown", onKey);
      for (const video of Array.from(preview.querySelectorAll("video"))) {
        video.pause();
      }
      options.onBack();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      results.scrollTop += event.key === "ArrowDown" ? 240 : -240;
    }
  };
  document.addEventListener("keydown", onKey);

  const progress = (done: number, total: number, label: string) => {
    status.textContent = label
      ? `Test en cours ${done + 1}/${total} : ${label}`
      : "";
  };
  return runProbe(options.version, preview, progress, cancel).then(
    async (report) => {
      if (!report || cancel.cancelled) return null;
      const summary = summarize(report);
      const base = `${summary.passed} clips lus sur ${summary.total}. Chromium ${report.environment.chromium ?? "inconnu"}.`;
      results.replaceChildren(renderReport(report));
      const collector = options.collector();
      if (collector) {
        status.textContent = `${base} Envoi des résultats…`;
        const sent = await sendReport(collector, report);
        status.textContent = `${base} ${sent ? "Résultats envoyés à l’ordinateur." : "Envoi impossible : prenez l’écran en photo."}`;
      } else {
        status.textContent = `${base} Prenez l’écran en photo pour partager le résultat.`;
      }
      return report;
    },
  );
}
