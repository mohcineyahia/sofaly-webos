import { forgetAccount } from "../store/account";
import { versionLabel, type App } from "./app";
import { signIn } from "./sign-in";
import { FocusList, action, followFocus, type Screen } from "./stack";
import { StatusView } from "./status";

export interface SignedOutOptions {
  /** The account was forgotten but some of its local data could not be erased. */
  cleanupFailed?: boolean;
}

const CLEANUP_FAILED =
  "Le compte est oublié, mais certaines de ses données n'ont pas pu être effacées de ce téléviseur.";

/** Signed-out root (C1): OK on "Se connecter" opens the sign-in form. */
export function signedOut(app: App, options: SignedOutOptions = {}): Screen {
  const element = document.createElement("section");
  element.className = "screen signed-out";
  const title = document.createElement("h1");
  title.textContent = "Sofaly";
  const release = document.createElement("p");
  release.className = "caption";
  release.textContent = versionLabel(app);
  const open = action("Se connecter", () => app.stack.push(signIn(app)));
  const status = new StatusView();
  element.append(title, release, open, status.element);

  const list = new FocusList([open]);
  followFocus(element, () => list);
  const retry = () => {
    if (forgetAccount(app.storage)) {
      status.set(null);
      list.items = [open];
      list.index = 0;
      list.focus();
    } else report();
  };
  const report = () => {
    status.set({
      kind: "error",
      message: CLEANUP_FAILED,
      retry,
      leave: () => {},
    });
    const button = status.element.querySelector("button");
    list.items = button ? [open, button] : [open];
    list.focus();
  };
  if (options.cleanupFailed) report();

  return {
    element,
    show: () => list.focus(),
    handleKey(key) {
      if (key === "up") return list.move(-1);
      if (key === "down") return list.move(1);
      return false;
    },
  };
}
