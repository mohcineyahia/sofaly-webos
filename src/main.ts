import { version } from "../package.json";
import { fetchLatestRelease } from "./api/releases";
import { launchCollector } from "./player/report";
import { showProbe } from "./ui/probe";
import { MemoryStorage } from "./store/memory-storage";
import { deviceStorage, startShell } from "./ui/shell";
import "./ui/tokens.css";
import "./ui/app.css";
import "./ui/probe.css";
import "./ui/player.css";

const root = document.querySelector("main");
if (!root) {
  throw new Error("Missing Sofaly application root");
}
const app = root;

// The collector address comes only from launch parameters (or ?collector= on a desktop
// browser), so no address is ever built into the package. Globals are read defensively because the
// CI package check runs this entry with a document only.
function collector(): string | null {
  const scope = globalThis as {
    PalmSystem?: { launchParams?: string };
    location?: { search: string };
  };
  if (scope.PalmSystem?.launchParams) {
    return launchCollector(scope.PalmSystem.launchParams);
  }
  const query = /[?&]collector=([^&]*)/.exec(scope.location?.search ?? "");
  return query
    ? launchCollector({ collector: decodeURIComponent(query[1]) })
    : null;
}

const screens = document.createElement("div");
screens.className = "screens";
app.replaceChildren(screens);
const storage = deviceStorage();
const shell = startShell(screens, {
  version,
  buildMark: import.meta.env.VITE_BUILD_MARK,
  storage,
  persistent: !(storage instanceof MemoryStorage),
  fetchLatestRelease: () => fetchLatestRelease(fetch),
});

// The M1 probe runs only when launched with a collector (npm run probe:tv). A run in progress
// reads the collector when it ends, so a relaunch during a run only updates the launch
// parameters it will use. Back cancels the run and returns to the interface.
let probing = false;
let surface: HTMLElement | null = null;

function closeProbe() {
  probing = false;
  surface?.remove();
  surface = null;
  shell.resume();
}

function probe() {
  if (probing) return;
  probing = true;
  surface?.remove();
  surface = document.createElement("div");
  app.append(surface);
  shell.pause();
  void showProbe(surface, { version, collector, onBack: closeProbe }).then(
    (report) => {
      if (report) probing = false;
    },
  );
}

document.addEventListener("webOSRelaunch", () => {
  if (collector()) probe();
});

if (collector()) probe();
