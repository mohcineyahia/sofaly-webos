import { versionLabel, type App } from "./app";
import { action, type Screen } from "./stack";
import { StatusView } from "./status";

/** Signed-out root (C1). Sign-in itself arrives with #54. */
export function signedOut(app: App): Screen {
  const element = document.createElement("section");
  element.className = "screen signed-out";
  const title = document.createElement("h1");
  title.textContent = "Sofaly";
  const release = document.createElement("p");
  release.className = "caption";
  release.textContent = versionLabel(app);
  const status = new StatusView();
  const signIn = action("Se connecter", () =>
    status.set({
      kind: "notice",
      message: "La connexion arrive avec la prochaine version.",
    }),
  );
  element.append(title, release, signIn, status.element);
  return {
    element,
    show: () => signIn.focus(),
    handleKey: () => false,
  };
}
