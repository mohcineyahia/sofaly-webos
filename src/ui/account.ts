import { forgetAccount, loadAccount } from "../store/account";
import type { App } from "./app";
import { signIn } from "./sign-in";
import { signedOut } from "./signed-out";
import { action, FocusList, followFocus, type Screen } from "./stack";
import { StatusView } from "./status";

let warnings = 0;

/**
 * Loss warning (C1, R4) with Cancel focused. Resolves true only when the viewer chooses
 * `confirmLabel`; Back, Cancel or a closed layer resolve false.
 */
export function lossWarning(
  app: App,
  title: string,
  message: string,
  confirmLabel: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (accepted: boolean) => {
      if (answered) return;
      answered = true;
      resolve(accepted);
      app.stack.dismiss(screen);
    };
    const layer = document.createElement("section");
    layer.className = "dialog-layer";
    const dialog = document.createElement("div");
    dialog.className = "dialog";
    dialog.setAttribute("role", "alertdialog");
    const heading = document.createElement("h2");
    heading.id = `warning-title-${++warnings}`;
    heading.textContent = title;
    const text = document.createElement("p");
    text.className = "dialog-message";
    text.id = `warning-text-${warnings}`;
    dialog.setAttribute("aria-labelledby", heading.id);
    dialog.setAttribute("aria-describedby", text.id);
    text.textContent = message;
    const buttons = [
      action("Annuler", () => answer(false)),
      action(confirmLabel, () => answer(true)),
    ];
    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    actions.append(...buttons);
    dialog.append(heading, text, actions);
    layer.append(dialog);
    const list = new FocusList(buttons);
    followFocus(actions, () => list);
    const screen: Screen = {
      element: layer,
      overlay: true,
      show: () => list.focus(),
      handleKey(key) {
        if (key === "left") return list.move(-1);
        if (key === "right") return list.move(1);
        return false;
      },
      dispose() {
        if (answered) return;
        answered = true;
        resolve(false);
      },
    };
    app.stack.push(screen);
  });
}

/** Account screen (C1): replace or forget the configured account, each behind a warning. */
export function account(app: App): Screen {
  const element = document.createElement("section");
  element.className = "screen account";
  const title = document.createElement("h1");
  title.textContent = "Compte";
  const caption = document.createElement("p");
  caption.className = "caption";
  caption.textContent = `Compte actif : ${app.account?.account.username ?? ""}`;
  const status = new StatusView();

  const replace = action("Remplacer", () => {
    status.set(null);
    const form: Screen = signIn(app, {
      confirm: () =>
        lossWarning(
          app,
          "Remplacer le compte ?",
          "Le nouveau compte est vérifié. Le remplacer effacera de ce téléviseur l'historique, les favoris et les réglages du compte actuel.",
          "Remplacer",
        ),
      onDeclined: () => app.stack.dismiss(form),
    });
    app.stack.push(form);
  });

  const forget = action("Oublier", () => {
    status.set(null);
    void lossWarning(
      app,
      "Oublier le compte ?",
      "Oublier ce compte effacera de ce téléviseur ses identifiants, son historique, ses favoris et ses réglages.",
      "Oublier",
    ).then((accepted) => {
      if (!accepted || !app.stack.contains(screen)) return;
      let cleanupFailed = false;
      if (!forgetAccount(app.storage)) {
        let remaining = app.account;
        try {
          remaining = loadAccount(app.storage);
        } catch {
          // Unreadable storage: keep presenting the account as configured.
        }
        if (remaining) {
          status.set({
            kind: "notice",
            message:
              "Le compte n'a pas pu être oublié. Il reste configuré sur ce téléviseur.",
          });
          return;
        }
        // The record is gone, so the account is forgotten; check whether its data is too.
        cleanupFailed = !forgetAccount(app.storage);
      }
      app.account = null;
      app.stack.reset(signedOut(app, { cleanupFailed }));
    });
  });

  const actions = document.createElement("div");
  actions.className = "account-actions";
  actions.append(replace, forget);
  element.append(title, caption, actions, status.element);
  const list = new FocusList([replace, forget]);
  followFocus(actions, () => list);
  const screen: Screen = {
    element,
    show: () => list.focus(),
    handleKey(key) {
      if (key === "up") return list.move(-1);
      if (key === "down") return list.move(1);
      return false;
    },
  };
  return screen;
}
