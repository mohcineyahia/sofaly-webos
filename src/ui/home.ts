import { versionLabel, type App } from "./app";
import type { Screen } from "./stack";

/** Signed-in root. The Movies, Series and Account entries arrive with #56. */
export function home(app: App): Screen {
  const element = document.createElement("section");
  element.className = "screen home";
  const title = document.createElement("h1");
  title.textContent = "Sofaly";
  title.tabIndex = -1;
  const release = document.createElement("p");
  release.className = "caption";
  release.textContent = versionLabel(app);
  element.append(title, release);
  return {
    element,
    show: () => title.focus(),
    handleKey: () => false,
  };
}
