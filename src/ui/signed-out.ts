import {
  clearRefused,
  forgetAccount,
  loadAccount,
  verifyAccess,
} from "../store/account";
import { lossWarning } from "./account";
import { versionLabel, type App } from "./app";
import { brandTitle } from "./logo";
import { signIn } from "./sign-in";
import { FocusList, action, followFocus, type Screen } from "./stack";
import { StatusView } from "./status";

export interface SignedOutOptions {
  /** The account was forgotten but some of its local data could not be erased. */
  cleanupFailed?: boolean;
  /** The server refused the saved account; its data stays until a replacement succeeds. */
  refused?: boolean;
}

const CLEANUP_FAILED =
  "Le compte est oublié, mais certaines de ses données n'ont pas pu être effacées de ce téléviseur.";

const REFUSED =
  "Le serveur a refusé l'accès au compte enregistré. Ses données restent sur ce téléviseur.";

const KEPT = "Le compte enregistré et ses données restent sur ce téléviseur.";

/**
 * Signed-out root (C1): OK on "Se connecter" opens the sign-in form. After a refusal it
 * explains and offers to try the saved account again; signing in with another account
 * then goes through the loss warning.
 */
export function signedOut(app: App, options: SignedOutOptions = {}): Screen {
  const element = document.createElement("section");
  element.className = "screen signed-out";
  const title = brandTitle("brand brand-stacked");
  const release = document.createElement("p");
  release.className = "caption";
  release.textContent = versionLabel(app);
  const open = action("Se connecter", () => {
    // Opening the form ends a running check, so a late reply cannot replace the form.
    if (checking) stopCheck(false);
    app.stack.push(
      options.refused
        ? signIn(app, {
            saved: true,
            confirm: () =>
              lossWarning(
                app,
                "Remplacer le compte ?",
                "Le nouveau compte est vérifié. Le remplacer effacera de ce téléviseur l'historique, les favoris et les réglages du compte enregistré.",
                "Remplacer",
              ),
          })
        : signIn(app),
    );
  });
  const status = new StatusView();
  element.append(title, release, open, status.element);

  const list = new FocusList([open]);
  let checking: AbortController | null = null;
  let screen: Screen | null = null;
  const show = (
    next: Parameters<StatusView["set"]>[0],
    focusStatus: boolean,
  ) => {
    status.set(next);
    const button = status.element.querySelector("button");
    list.items = button ? [open, button] : [open];
    list.index = focusStatus && button ? 1 : 0;
    if (screen && app.stack.isTop(screen)) list.focus();
  };
  const refused = (message: string, focusStatus: boolean) =>
    show(
      { kind: "error", message, retry: recheck, leave: () => {} },
      focusStatus,
    );
  function stopCheck(focusStatus: boolean) {
    checking?.abort();
    checking = null;
    refused(REFUSED, focusStatus);
  }
  // The saved account comes back only once the server confirms it again (C1 continuity).
  function recheck() {
    const saved = loadAccount(app.storage);
    if (!saved) {
      show(
        { kind: "notice", message: "Aucun compte n'est enregistré." },
        false,
      );
      return;
    }
    const controller = new AbortController();
    checking = controller;
    show(
      {
        kind: "loading",
        message: "Vérification de l'accès…",
        cancel: () => stopCheck(true),
      },
      true,
    );
    void verifyAccess(saved.account, { signal: controller.signal }).then(
      (verification) => {
        if (checking !== controller) return;
        checking = null;
        const current = loadAccount(app.storage);
        if (
          verification.status === "confirmed" &&
          current?.scope === saved.scope
        ) {
          clearRefused(app.storage, current.scope);
          app.account = current;
          app.restart();
        } else if (verification.status === "unavailable")
          refused(`Le serveur est injoignable pour le moment. ${KEPT}`, true);
        else if (verification.status === "refused") refused(REFUSED, true);
        else if (verification.status !== "confirmed")
          refused(`Accès non confirmé. ${KEPT}`, true);
        else refused(REFUSED, true);
      },
    );
  }
  if (options.refused) refused(REFUSED, false);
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

  screen = {
    element,
    show: () => list.focus(),
    handleKey(key) {
      if (key === "up") return list.move(-1);
      if (key === "down") return list.move(1);
      // Back cancels a running check rather than leaving the app.
      if (key === "back" && checking) {
        status.element.querySelector("button")?.click();
        return true;
      }
      return false;
    },
    dispose: () => checking?.abort(),
  };
  return screen;
}
