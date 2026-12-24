import { forgetAccount, loadAccount } from "../store/account";
import type { App } from "./app";
import { messages } from "./i18n";
import { signIn } from "./sign-in";
import { action, FocusList, followFocus, type Screen } from "./stack";
import { StatusView } from "./status";

const text = messages(
  {
    cancel: "Annuler",
    title: "Compte",
    active: (name: string) => `Compte actif : ${name}`,
    replace: "Remplacer",
    replaceTitle: "Remplacer le compte ?",
    replaceMessage:
      "Le nouveau compte est vérifié. Le remplacer effacera de ce téléviseur l'historique, les favoris et les réglages du compte actuel.",
    forget: "Oublier",
    forgetTitle: "Oublier le compte ?",
    forgetMessage:
      "Oublier ce compte effacera de ce téléviseur ses identifiants, son historique, ses favoris et ses réglages.",
    forgetFailed:
      "Le compte n'a pas pu être oublié. Il reste configuré sur ce téléviseur.",
  },
  {
    cancel: "Cancel",
    title: "Account",
    active: (name: string) => `Active account: ${name}`,
    replace: "Replace",
    replaceTitle: "Replace the account?",
    replaceMessage:
      "The new account is verified. Replacing it will erase the current account's history, favorites and settings from this TV.",
    forget: "Forget",
    forgetTitle: "Forget the account?",
    forgetMessage:
      "Forgetting this account will erase its credentials, history, favorites and settings from this TV.",
    forgetFailed:
      "The account could not be forgotten. It stays set up on this TV.",
  },
);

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
    const body = document.createElement("p");
    body.className = "dialog-message";
    body.id = `warning-text-${warnings}`;
    dialog.setAttribute("aria-labelledby", heading.id);
    dialog.setAttribute("aria-describedby", body.id);
    body.textContent = message;
    const buttons = [
      action(text().cancel, () => answer(false)),
      action(confirmLabel, () => answer(true)),
    ];
    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    actions.append(...buttons);
    dialog.append(heading, body, actions);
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
  title.textContent = text().title;
  const caption = document.createElement("p");
  caption.className = "caption";
  caption.textContent = text().active(app.account?.account.username ?? "");
  const status = new StatusView();

  const replace = action(text().replace, () => {
    status.set(null);
    const form: Screen = signIn(app, {
      confirm: () =>
        lossWarning(
          app,
          text().replaceTitle,
          text().replaceMessage,
          text().replace,
        ),
      onDeclined: () => app.stack.dismiss(form),
    });
    app.stack.push(form);
  });

  const forget = action(text().forget, () => {
    status.set(null);
    void lossWarning(
      app,
      text().forgetTitle,
      text().forgetMessage,
      text().forget,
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
            message: text().forgetFailed,
          });
          return;
        }
        // The record is gone, so the account is forgotten; check whether its data is too.
        cleanupFailed = !forgetAccount(app.storage);
      }
      app.signOut({ cleanupFailed });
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
