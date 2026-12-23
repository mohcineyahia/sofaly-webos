import { streamUrl } from "../api/catalog";
import {
  readAgain,
  readHead,
  readIndex,
  type IndexRequest,
  type Reading,
} from "../player/mkv-check";
import type { App } from "./app";
import { playback, type Playable } from "./playback";
import { action, FocusList, followFocus, type Screen } from "./stack";

const WATCH_S = 60;
const STALL_S = 5;

interface Run {
  head?: string;
  index?: string;
  during?: string;
  next?: IndexRequest;
}

/** Kept until the app restarts: one request per step and title, and none after a refusal. */
interface Session {
  stopped: boolean;
  runs: Map<string, Run>;
}
const sessions = new WeakMap<App, Session>();

/** Step 3, handed to the player only when the video is opened from the test screen. */
export interface PlaybackTest {
  readonly ready: boolean;
  readonly line: string;
  start(video: HTMLVideoElement, show: () => void): PlaybackWatch;
}

export interface PlaybackWatch {
  /** The viewer paused or skipped: the media clock no longer proves anything. */
  disturb(): void;
  stopped(naturalEnd: boolean): void;
  dispose(): void;
}

function playbackTest(
  session: Session,
  run: Run,
  address: () => string,
): PlaybackTest {
  return {
    get ready() {
      return !session.stopped && !run.during;
    },
    get line() {
      return run.during ? `Test MKV, étape 3 : ${run.during}` : "";
    },
    start(video, show) {
      const controller = new AbortController();
      const from = video.currentTime;
      let disturbed = false;
      let answer = "requête en cours";
      let cut: string | undefined;
      const update = () => {
        run.during = `${answer} · vidéo interrompue ${cut ?? `: surveillance ${WATCH_S} s…`}`;
        show();
      };
      const timer = setTimeout(() => {
        const stalled = video.currentTime - from < WATCH_S - STALL_S;
        cut = disturbed ? "inconnu" : stalled ? "oui" : "non";
        session.stopped ||= cut === "oui";
        update();
      }, WATCH_S * 1000);
      update();
      void readAgain(address(), controller.signal).then((reading) => {
        if (controller.signal.aborted) return;
        answer = reading.line;
        session.stopped ||= reading.stop;
        update();
      });
      return {
        disturb() {
          disturbed = true;
        },
        stopped(naturalEnd) {
          clearTimeout(timer);
          if (naturalEnd) cut ??= "inconnu";
          else {
            cut = cut === "non" ? `oui, après plus de ${WATCH_S} s` : "oui";
            session.stopped = true;
          }
          update();
        },
        dispose() {
          clearTimeout(timer);
          controller.abort();
          cut ??= "inconnu";
          update();
        },
      };
    },
  };
}

export function mkvTest(app: App, item: Playable): Screen {
  if (!app.account) throw new Error("No configured account");
  const { account, scope } = app.account;
  const session = sessions.get(app) ?? { stopped: false, runs: new Map() };
  sessions.set(app, session);
  const key = `${scope}/${item.type}/${item.id}`;
  const run: Run = session.runs.get(key) ?? {};
  session.runs.set(key, run);
  const address = () => streamUrl(account, item.type, item.id, item.extension);
  const during = playbackTest(session, run, address);

  const element = document.createElement("section");
  element.className = "screen account";
  const title = document.createElement("h1");
  title.textContent = "Test MKV";
  const note = document.createElement("p");
  note.className = "status-message";
  note.textContent =
    "Fermez toute autre lecture sur ce compte. Chaque bouton envoie une seule requête, sans nouvel essai.";
  const results = document.createElement("div");
  results.setAttribute("role", "status");
  const buttons = document.createElement("div");
  buttons.className = "account-actions";
  element.append(title, note, results, buttons);
  const list = new FocusList([]);
  followFocus(buttons, () => list);
  const leaving = new AbortController();
  let busy = false;

  function send(
    step: "head" | "index",
    request: () => Promise<Reading & Pick<Run, "next">>,
  ) {
    busy = true;
    render();
    void request().then((reading) => {
      // Leaving cancels the request; that is not an answer from the server.
      if (leaving.signal.aborted) return;
      busy = false;
      run[step] = reading.line;
      run.next = reading.next;
      session.stopped ||= reading.stop;
      render();
    });
  }

  /** The next step only: the index is always read before a video is opened. */
  function nextStep() {
    const { next } = run;
    // Holds the focus: an impatient second OK must not leave and cancel the request.
    if (busy) return [action("Requête en cours…", () => {})];
    if (session.stopped) return [];
    if (!run.head)
      return [
        action("1 · Lire le début du fichier", () =>
          send("head", () => readHead(address(), leaving.signal)),
        ),
      ];
    if (next)
      return [
        action("2 · Lire l’index", () =>
          send("index", () => readIndex(address(), next, leaving.signal)),
        ),
      ];
    if (run.during) return [];
    return [
      action("3 · Lancer la vidéo, puis ouvrir Sous-titres", () =>
        app.stack.push(playback(app, { ...item, mkvTest: during })),
      ),
    ];
  }

  function render() {
    const lines = [
      run.head && `1 · Début du fichier : ${run.head}`,
      run.index && `2 · Index : ${run.index}`,
      run.during && `3 · Pendant la lecture : ${run.during}`,
      session.stopped &&
        "Test arrêté : réponse inattendue ou vidéo coupée. Aucune autre requête ne sera envoyée.",
    ].filter((line) => typeof line === "string");
    results.replaceChildren(
      ...lines.map((line) => {
        const paragraph = document.createElement("p");
        paragraph.textContent = line;
        return paragraph;
      }),
    );
    list.items = [
      ...nextStep(),
      action("Retour", () => app.stack.dismiss(screen)),
    ];
    list.index = 0;
    buttons.replaceChildren(...list.items);
    if (app.stack.isTop(screen)) list.focus();
  }

  const screen: Screen = {
    element,
    show: render,
    handleKey(pressed) {
      return pressed === "up" || pressed === "down"
        ? list.move(pressed === "up" ? -1 : 1)
        : false;
    },
    dispose: () => leaving.abort(),
  };
  return screen;
}
