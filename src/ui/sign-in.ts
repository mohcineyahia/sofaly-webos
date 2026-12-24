import { parseServer, type Account } from "../api/xtream";
import { replaceAccount, type ReplaceOutcome } from "../store/account";
import type { App } from "./app";
import type { Key } from "./keys";
import { action, FocusList, followFocus, type Screen } from "./stack";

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
    input.placeholder = "Clavier du téléviseur ou appli LG ThinQ";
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
    const shift = key("Maj", () =>
      relayout(() => {
        page = "letters";
        upper = !upper;
      }),
    );
    shift.setAttribute("aria-pressed", String(upper && page === "letters"));
    rows.push([
      shift,
      key(page === "letters" ? "Symboles" : "Lettres", () =>
        relayout(() => {
          page = page === "letters" ? "symbols" : "letters";
        }),
      ),
      key("Espace", () => type(" "), true),
      key("Effacer", erase),
      key("Tout effacer", clear),
      key("Terminé", () => app.stack.dismiss(screen)),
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

const FIELDS: { name: FieldName; label: string; concealed: boolean }[] = [
  { name: "server", label: "Adresse du serveur", concealed: false },
  { name: "username", label: "Nom du compte", concealed: false },
  { name: "password", label: "Mot de passe", concealed: true },
];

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
    app.account || options.saved ? "Nouveau compte" : "Connexion",
  );
  const hint = element(
    "p",
    "caption",
    "Saisissez les informations fournies par votre service.",
  );
  const error = element("p", "form-error");
  error.setAttribute("role", "alert");
  error.hidden = true;

  const buttons = FIELDS.map(({ name, label, concealed }) => {
    const button = element("button", "field focusable");
    button.type = "button";
    const caption = element("span", "field-label", label);
    const value = element("span", "field-value");
    button.append(caption, value);
    const render = () => {
      const text = candidate[name];
      value.textContent = text
        ? concealed
          ? conceal(text)
          : text
        : "Non renseigné";
      value.classList.toggle("empty", !text);
    };
    render();
    button.addEventListener("click", () =>
      app.stack.push(
        keyboard(app, {
          label,
          concealed,
          get: () => candidate[name],
          set: (text) => {
            candidate[name] = text;
            render();
          },
        }),
      ),
    );
    return button;
  });

  const problem = (): [number, string] | null => {
    if (!candidate.server.trim()) return [0, "Saisissez l'adresse du serveur."];
    if (!parseServer(candidate.server))
      return [0, "Cette adresse de serveur n'est pas valide."];
    if (!candidate.username) return [1, "Saisissez le nom du compte."];
    if (!candidate.password) return [2, "Saisissez le mot de passe."];
    return null;
  };

  const submit = action("Se connecter", () => {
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

const UNCONFIRMED =
  "Accès non confirmé : le serveur n'a pas renvoyé de catalogue exploitable.";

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
  const show = (text: string, controls: HTMLButtonElement[]) => {
    message.textContent = text;
    actions.replaceChildren(...controls);
    list = new FocusList(controls);
    if (app.stack.isTop(screen)) list.focus();
  };
  const failed = (text: string, retry: boolean) =>
    show(text, [
      ...(retry ? [action("Réessayer", start)] : []),
      action("Corriger", leave),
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
          `Le compte n'a pas pu être enregistré sur ce téléviseur. ${
            app.account || options.saved
              ? "Le compte actuel est conservé."
              : "Aucun compte n'est configuré."
          }`,
          true,
        );
        return;
      case "not-verified": {
        const status = outcome.verification.status;
        if (status === "refused")
          failed("Le serveur a refusé l'accès avec ces identifiants.", false);
        else if (status === "unavailable")
          failed("Le serveur est injoignable pour le moment.", true);
        else failed(UNCONFIRMED, true);
      }
    }
  }

  function start() {
    show("Vérification de l'accès…", [action("Annuler", leave)]);
    void replaceAccount(app.storage, account, {
      signal: controller.signal,
      confirm: options.confirm ?? (() => Promise.resolve(false)),
    }).then(settle, () => {
      if (app.stack.contains(screen))
        failed("Une erreur inattendue est survenue.", true);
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
