import { version } from "../package.json";
import { launchCollector } from "./player/report";
import { showProbe } from "./ui/probe";
import { showWelcome } from "./ui/welcome";
import "./ui/tokens.css";
import "./ui/welcome.css";
import "./ui/probe.css";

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

// A run in progress reads the collector when it ends, so a relaunch during a run only updates the
// launch parameters it will use. Back cancels the run and releases the guard.
let probing = false;

function home() {
  probing = false;
  showWelcome(app, version, import.meta.env.VITE_BUILD_MARK, probe);
}

function probe() {
  if (probing) return;
  probing = true;
  void showProbe(app, { version, collector, onBack: home }).then((report) => {
    if (report) probing = false;
  });
}

document.addEventListener("webOSRelaunch", () => {
  if (collector()) probe();
});

if (collector()) {
  probe();
} else {
  home();
}
