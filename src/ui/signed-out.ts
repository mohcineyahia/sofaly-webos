import {
  clearRefused,
  forgetAccount,
  loadAccount,
  verifyAccess,
} from "../store/account";
import { lossWarning } from "./account";
import { versionLabel, type App } from "./app";
import { messages } from "./i18n";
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

const text = messages(
  {
    cleanupFailed:
      "Le compte est oublié, mais certaines de ses données n'ont pas pu être effacées de ce téléviseur.",
    refused:
      "Le serveur a refusé l'accès au compte enregistré. Ses données restent sur ce téléviseur.",
    kept: "Le compte enregistré et ses données restent sur ce téléviseur.",
    signIn: "Se connecter",
    replaceTitle: "Remplacer le compte ?",
    replaceMessage:
      "Le nouveau compte est vérifié. Le remplacer effacera de ce téléviseur l'historique, les favoris et les réglages du compte enregistré.",
    replace: "Remplacer",
    noSaved: "Aucun compte n'est enregistré.",
    verifying: "Vérification de l'accès…",
    unavailable: "Le serveur est injoignable pour le moment.",
    unconfirmed: "Accès non confirmé.",
  },
  {
    cleanupFailed:
      "The account is forgotten, but some of its data could not be erased from this TV.",
    refused:
      "The server refused access to the saved account. Its data stays on this TV.",
    kept: "The saved account and its data stay on this TV.",
    signIn: "Sign in",
    replaceTitle: "Replace the account?",
    replaceMessage:
      "The new account is verified. Replacing it will erase the saved account's history, favorites and settings from this TV.",
    replace: "Replace",
    noSaved: "No account is saved.",
    verifying: "Checking access…",
    unavailable: "The server cannot be reached right now.",
    unconfirmed: "Access not confirmed.",
  },
);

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
  const open = action(text().signIn, () => {
    // Opening the form ends a running check, so a late reply cannot replace the form.
    if (checking) stopCheck(false);
    app.stack.push(
      options.refused
        ? signIn(app, {
            saved: true,
            confirm: () =>
              lossWarning(
                app,
                text().replaceTitle,
                text().replaceMessage,
                text().replace,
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
    refused(text().refused, focusStatus);
  }
  // The saved account comes back only once the server confirms it again (C1 continuity).
  function recheck() {
    const saved = loadAccount(app.storage);
    if (!saved) {
      show({ kind: "notice", message: text().noSaved }, false);
      return;
    }
    const controller = new AbortController();
    checking = controller;
    show(
      {
        kind: "loading",
        message: text().verifying,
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
          refused(`${text().unavailable} ${text().kept}`, true);
        else if (verification.status === "refused")
          refused(text().refused, true);
        else if (verification.status !== "confirmed")
          refused(`${text().unconfirmed} ${text().kept}`, true);
        else refused(text().refused, true);
      },
    );
  }
  if (options.refused) refused(text().refused, false);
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
      message: text().cleanupFailed,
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
