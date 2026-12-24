import { parseServer, type Account } from "../api/xtream";
import { replaceAccount, type ReplaceOutcome } from "../store/account";
import type { App } from "./app";
import { messages } from "./i18n";
import type { Key } from "./keys";
import { action, FocusList, followFocus, type Screen } from "./stack";

const text = messages(
  {
    placeholder: "Clavier du téléviseur ou appli LG ThinQ",
    shift: "Maj",
    symbols: "Symboles",
    letters: "Lettres",
    space: "Espace",
    erase: "Effacer",
    clearAll: "Tout effacer",
    done: "Terminé",
    server: "Adresse du serveur",
    username: "Nom du compte",
    password: "Mot de passe",
    newAccount: "Nouveau compte",
    signInTitle: "Connexion",
    intro: "Saisissez les informations fournies par votre service.",
    empty: "Non renseigné",
    enterServer: "Saisissez l'adresse du serveur.",
    invalidServer: "Cette adresse de serveur n'est pas valide.",
    enterUsername: "Saisissez le nom du compte.",
    enterPassword: "Saisissez le mot de passe.",
    submit: "Se connecter",
    unconfirmed:
      "Accès non confirmé : le serveur n'a pas renvoyé de catalogue exploitable.",
    retry: "Réessayer",
    correct: "Corriger",
    saveFailed: "Le compte n'a pas pu être enregistré sur ce téléviseur.",
    currentKept: "Le compte actuel est conservé.",
    noAccount: "Aucun compte n'est configuré.",
    refused: "Le serveur a refusé l'accès avec ces identifiants.",
    unavailable: "Le serveur est injoignable pour le moment.",
    verifying: "Vérification de l'accès…",
    cancel: "Annuler",
    unexpected: "Une erreur inattendue est survenue.",
  },
  {
    placeholder: "TV keyboard or LG ThinQ app",
    shift: "Shift",
    symbols: "Symbols",
    letters: "Letters",
    space: "Space",
    erase: "Delete",
    clearAll: "Clear all",
    done: "Done",
    server: "Server address",
    username: "Account name",
    password: "Password",
    newAccount: "New account",
    signInTitle: "Sign in",
    intro: "Enter the details provided by your service.",
    empty: "Not filled in",
    enterServer: "Enter the server address.",
    invalidServer: "This server address is not valid.",
    enterUsername: "Enter the account name.",
    enterPassword: "Enter the password.",
    submit: "Sign in",
    unconfirmed:
      "Access not confirmed: the server did not return a usable catalog.",
    retry: "Retry",
    correct: "Edit",
    saveFailed: "The account could not be saved on this TV.",
    currentKept: "The current account is kept.",
    noAccount: "No account is set up.",
    refused: "The server refused access with these credentials.",
    unavailable: "The server cannot be reached right now.",
    verifying: "Checking access…",
    cancel: "Cancel",
    unexpected: "Something unexpected went wrong.",
  },
);

const MAX_LENGTH = 256;

const PAGES = {
  letters: ["1234567890", "abcdefghij", "klmnopqrst", "uvwxyz.-_@"],
  symbols: [":/?#[]!$&'", "()*+,;=%~^", '`{}|\\"<>'],
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function conceal(value: string): string {
  return "•".repeat([...value].length);
}

interface FieldEditor {
  label: string;
  concealed: boolean;
  /**
   * Shows the value in a real text input above the keys, which the TV's own keyboard and
   * the LG ThinQ phone app can type into once it has focus. Never for a concealed value.
   */
  native?: boolean;
  get(): string;
  set(value: string): void;
}

/**
 * On-screen keyboard for one field, driven by arrows and OK. Edits apply as they are typed;
 * Back or "Terminé" closes the keyboard and returns focus to the field. With `native`, Up
 * from the first row of keys focuses the text input; Down returns to the keys.
 */
export function keyboard(app: App, field: FieldEditor): Screen {
  const layer = element("section", "keyboard-layer");
  const panel = element("div", "keyboard");
  const label = element("p", "keyboard-label", field.label);
  const native = field.native === true && !field.concealed;
  const input = native ? element("input", "keyboard-preview") : null;
  const preview = input ?? element("p", "keyboard-preview");
  const entry = input ? element("div", "keyboard-entry") : preview;
  if (input) entry.append(input);
  const grid = element("div", "keyboard-grid");
  panel.append(label, entry, grid);
  layer.append(panel);

  let page: keyof typeof PAGES = "letters";
  let upper = false;
  let rows: HTMLButtonElement[][] = [];
  let row = 0;
  let column = 0;
  let onInput = false;

  if (input) {
    input.type = "text";
    input.maxLength = MAX_LENGTH;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("aria-label", field.label);
    input.placeholder = text().placeholder;
    // Typing from the TV's keyboard or a phone applies as it goes, like the keys.
    input.addEventListener("input", () => field.set(input.value));
    input.addEventListener("focus", () => (onInput = true));
  }

  const refresh = () => {
    const value = field.get();
    if (input) {
      if (input.value !== value) input.value = value;
    } else preview.textContent = field.concealed ? conceal(value) : value;
  };
  const type = (text: string) => {
    const value = field.get();
    if ([...value].length >= MAX_LENGTH) return;
    field.set(value + text);
    refresh();
  };
  const erase = () => {
    const chars = [...field.get()];
    chars.pop();
    field.set(chars.join(""));
    refresh();
  };
  const clear = () => {
    field.set("");
    refresh();
  };
  const key = (text: string, onActivate: () => void, wide = false) => {
    const button = action(text, onActivate);
    button.className = `key focusable${wide ? " key-wide" : ""}`;
    return button;
  };
  const relayout = (change: () => void) => {
    const onControls = row === rows.length - 1;
    change();
    build();
    if (onControls) row = rows.length - 1;
    focus();
  };

  function build() {
    rows = PAGES[page].map((line) =>
      [...line].map((char) => {
        const typed = upper ? char.toUpperCase() : char;
        return key(typed, () => type(typed));
      }),
    );
    const labels = text();
    const shift = key(labels.shift, () =>
      relayout(() => {
        page = "letters";
        upper = !upper;
      }),
    );
    shift.setAttribute("aria-pressed", String(upper && page === "letters"));
    rows.push([
      shift,
      key(page === "letters" ? labels.symbols : labels.letters, () =>
        relayout(() => {
          page = page === "letters" ? "symbols" : "letters";
        }),
      ),
      key(labels.space, () => type(" "), true),
      key(labels.erase, erase),
      key(labels.clearAll, clear),
      key(labels.done, () => app.stack.dismiss(screen)),
    ]);
    grid.replaceChildren(
      ...rows.map((buttons) => {
        const line = element("div", "keyboard-row");
        line.append(...buttons);
        return line;
      }),
    );
  }

  function focus() {
    if (onInput && input) {
      input.focus();
      return;
    }
    row = Math.min(row, rows.length - 1);
    column = Math.min(column, rows[row].length - 1);
    rows[row][column].focus();
  }

  function move(rowDelta: number, columnDelta: number): boolean {
    if (onInput) {
      // Left and Right belong to the text being typed.
      if (rowDelta <= 0) return false;
      onInput = false;
      focus();
      return true;
    }
    const nextRow = row + rowDelta;
    if (nextRow < 0 && input) {
      onInput = true;
      focus();
      return true;
    }
    if (nextRow < 0 || nextRow >= rows.length) return false;
    if (rowDelta === 0) {
      const nextColumn = column + columnDelta;
      if (nextColumn < 0 || nextColumn >= rows[row].length) return false;
      column = nextColumn;
    } else {
      // Rows differ in length; keep the same relative position across the row.
      const from = rows[row].length - 1;
      const to = rows[nextRow].length - 1;
      column = from > 0 ? Math.round((column * to) / from) : 0;
    }
    row = nextRow;
    focus();
    return true;
  }

  grid.addEventListener("focusin", (event) => {
    onInput = false;
    rows.forEach((buttons, index) => {
      const found = buttons.indexOf(event.target as HTMLButtonElement);
      if (found >= 0) {
        row = index;
        column = found;
      }
    });
  });

  const screen: Screen = {
    element: layer,
    overlay: true,
    show: focus,
    handleKey(pressed: Key) {
      if (pressed === "up") return move(-1, 0);
      if (pressed === "down") return move(1, 0);
      if (pressed === "left") return move(0, -1);
      if (pressed === "right") return move(0, 1);
      return false;
    },
  };
  build();
  refresh();
  return screen;
}

export interface SignInOptions {
  /**
   * Asks the viewer to accept the loss of the current account's data. Only called after a
   * successful verification, and only when an account is configured.
   */
  confirm?: () => Promise<boolean>;
  /** Called when the viewer declines that loss; the form closes by default. */
  onDeclined?: () => void;
  /** An account stays saved on this TV even though no session is active. */
  saved?: boolean;
}

type FieldName = keyof Account;

/** The form's fields, labelled in the interface language at the time the form is built. */
function fields(): { name: FieldName; label: string; concealed: boolean }[] {
  return [
    { name: "server", label: text().server, concealed: false },
    { name: "username", label: text().username, concealed: false },
    { name: "password", label: text().password, concealed: true },
  ];
}

/**
 * Sign-in form (C1). The candidate lives in this screen only: it is never saved before a
 * successful verification, and Back discards it.
 */
export function signIn(app: App, options: SignInOptions = {}): Screen {
  const candidate: Account = { server: "", username: "", password: "" };
  const section = element("section", "screen sign-in");
  const title = element(
    "h1",
    "",
    app.account || options.saved ? text().newAccount : text().signInTitle,
  );
  const hint = element("p", "caption", text().intro);
  const error = element("p", "form-error");
  error.setAttribute("role", "alert");
  error.hidden = true;

  const buttons = fields().map(({ name, label, concealed }) => {
    const button = element("button", "field focusable");
    button.type = "button";
    const caption = element("span", "field-label", label);
    const value = element("span", "field-value");
    button.append(caption, value);
    const render = () => {
      const typed = candidate[name];
      value.textContent = typed
        ? concealed
          ? conceal(typed)
          : typed
        : text().empty;
      value.classList.toggle("empty", !typed);
    };
    render();
    button.addEventListener("click", () =>
      app.stack.push(
        keyboard(app, {
          label,
          concealed,
          get: () => candidate[name],
          set: (typed) => {
            candidate[name] = typed;
            render();
          },
        }),
      ),
    );
    return button;
  });

  const problem = (): [number, string] | null => {
    if (!candidate.server.trim()) return [0, text().enterServer];
    if (!parseServer(candidate.server)) return [0, text().invalidServer];
    if (!candidate.username) return [1, text().enterUsername];
    if (!candidate.password) return [2, text().enterPassword];
    return null;
  };

  const submit = action(text().submit, () => {
    const found = problem();
    error.hidden = !found;
    error.textContent = found?.[1] ?? "";
    if (found) {
      list.index = found[0];
      list.focus();
      return;
    }
    app.stack.push(
      verification(
        app,
        { ...candidate, server: parseServer(candidate.server) ?? "" },
        {
          ...options,
          onDeclined: options.onDeclined ?? (() => app.stack.dismiss(screen)),
        },
      ),
    );
  });
  submit.classList.add("submit");

  const form = element("div", "form");
  form.append(...buttons, error, submit);
  section.append(title, hint, form);
  const list = new FocusList([...buttons, submit]);
  followFocus(form, () => list);

  const screen: Screen = {
    element: section,
    show: () => list.focus(),
    handleKey(key) {
      if (key === "up") return list.move(-1);
      if (key === "down") return list.move(1);
      return false;
    },
    dispose() {
      candidate.server = candidate.username = candidate.password = "";
    },
  };
  return screen;
}

/**
 * Verification layer over the form: Cancel is focused while the request runs, and Back or
 * Cancel aborts it. A reply that arrives after the layer closed changes nothing.
 */
function verification(
  app: App,
  account: Account,
  options: Required<Pick<SignInOptions, "onDeclined">> & SignInOptions,
): Screen {
  const controller = new AbortController();
  const layer = element("section", "dialog-layer");
  const dialog = element("div", "dialog");
  const message = element("p", "dialog-message");
  message.setAttribute("role", "status");
  const actions = element("div", "dialog-actions");
  dialog.append(message, actions);
  layer.append(dialog);
  let list = new FocusList([]);
  followFocus(actions, () => list);

  const leave = () => app.stack.dismiss(screen);
  const show = (note: string, controls: HTMLButtonElement[]) => {
    message.textContent = note;
    actions.replaceChildren(...controls);
    list = new FocusList(controls);
    if (app.stack.isTop(screen)) list.focus();
  };
  const failed = (note: string, retry: boolean) =>
    show(note, [
      ...(retry ? [action(text().retry, start)] : []),
      action(text().correct, leave),
    ]);

  function settle(outcome: ReplaceOutcome) {
    if (!app.stack.contains(screen)) return;
    switch (outcome.status) {
      case "switched":
        app.account = outcome.active;
        app.restart();
        return;
      case "canceled":
        leave();
        return;
      case "declined":
        options.onDeclined();
        return;
      case "save-failed":
        failed(
          `${text().saveFailed} ${
            app.account || options.saved ? text().currentKept : text().noAccount
          }`,
          true,
        );
        return;
      case "not-verified": {
        const status = outcome.verification.status;
        if (status === "refused") failed(text().refused, false);
        else if (status === "unavailable") failed(text().unavailable, true);
        else failed(text().unconfirmed, true);
      }
    }
  }

  function start() {
    show(text().verifying, [action(text().cancel, leave)]);
    void replaceAccount(app.storage, account, {
      signal: controller.signal,
      confirm: options.confirm ?? (() => Promise.resolve(false)),
    }).then(settle, () => {
      if (app.stack.contains(screen)) failed(text().unexpected, true);
    });
  }

  const screen: Screen = {
    element: layer,
    overlay: true,
    show: () => list.focus(),
    handleKey(key) {
      if (key === "left") return list.move(-1);
      if (key === "right") return list.move(1);
      return false;
    },
    dispose: () => controller.abort(),
  };
  start();
  return screen;
}
