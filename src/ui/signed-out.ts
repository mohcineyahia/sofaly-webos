import { versionLabel, type App } from "./app";
import { signIn } from "./sign-in";
import { action, type Screen } from "./stack";

/** Signed-out root (C1): OK on "Se connecter" opens the sign-in form. */
export function signedOut(app: App): Screen {
  const element = document.createElement("section");
  element.className = "screen signed-out";
  const title = document.createElement("h1");
  title.textContent = "Sofaly";
  const release = document.createElement("p");
  release.className = "caption";
  release.textContent = versionLabel(app);
  const open = action("Se connecter", () => app.stack.push(signIn(app)));
  element.append(title, release, open);
  return {
    element,
    show: () => open.focus(),
    handleKey: () => false,
  };
}
