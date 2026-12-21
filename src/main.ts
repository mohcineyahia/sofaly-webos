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
// browser), so no address is ever built into the package.
function collector(): string | null {
  const palm = (window as { PalmSystem?: { launchParams?: string } })
    .PalmSystem;
  if (palm?.launchParams) return launchCollector(palm.launchParams);
  const query = new URLSearchParams(location.search).get("collector");
  return query ? launchCollector({ collector: query }) : null;
}

let probing = false;

function home() {
  showWelcome(app, version, import.meta.env.VITE_BUILD_MARK, () =>
    probe(collector()),
  );
}

function probe(target: string | null) {
  if (probing) return;
  probing = true;
  void showProbe(app, { version, collector: target, onBack: home }).finally(
    () => {
      probing = false;
    },
  );
}

document.addEventListener("webOSRelaunch", () => {
  const target = collector();
  if (target) probe(target);
});

const initial = collector();
if (initial) {
  probe(initial);
} else {
  home();
}
