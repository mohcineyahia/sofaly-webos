import { loadAccount, type StorageLike } from "../store/account";
import { MemoryStorage } from "../store/memory-storage";
import { account } from "./account";
import type { App } from "./app";
import { BlockageHint } from "./hint";
import { home } from "./home";
import { toKey } from "./keys";
import { signedOut } from "./signed-out";
import { ScreenStack } from "./stack";

/** The TV's local storage, or memory when it is missing or refused. */
export function deviceStorage(): StorageLike {
  try {
    const storage = (globalThis as { localStorage?: StorageLike }).localStorage;
    // A store that exists but refuses reads would otherwise break startup.
    storage?.getItem("sofaly.account");
    if (storage) return storage;
  } catch {
    // Access can throw when storage is disabled; the session then lives in memory.
  }
  return new MemoryStorage();
}

/** Whether OK on `element` can run an action: a button, link or form field. */
function isControl(element: Element | null): boolean {
  return (
    element !== null &&
    ["BUTTON", "A", "INPUT", "SELECT", "TEXTAREA"].includes(element.tagName) &&
    !element.hasAttribute("disabled")
  );
}

export interface ShellOptions {
  version: string;
  buildMark: string | undefined;
  storage: StorageLike;
}

/**
 * Starts the interface in `container`: Home for a saved account, otherwise the signed-out
 * root. One key listener routes the remote to the top layer.
 */
export function startShell(container: HTMLElement, options: ShellOptions) {
  const stack = new ScreenStack(container);
  const app: App = {
    stack,
    storage: options.storage,
    version: options.version,
    buildMark: options.buildMark,
    account: loadAccount(options.storage),
    restart() {
      stack.reset(
        app.account ? home(app, { openAccount: account }) : signedOut(app),
      );
    },
  };

  let paused = false;
  const hint = new BlockageHint();
  container.append(hint.element);
  container.ownerDocument.addEventListener("keydown", (event) => {
    if (paused) return;
    const key = toKey(event);
    if (!key) return;
    // A held Back or OK repeats; only the physical press counts, so one press closes or
    // opens exactly one layer. Arrows keep repeating to scroll.
    if (event.repeat && (key === "back" || key === "ok")) {
      event.preventDefault();
      return;
    }
    const focus = container.ownerDocument.activeElement;
    const top = stack.top;
    const effective = stack.handleKey(key);
    const changed =
      container.ownerDocument.activeElement !== focus || stack.top !== top;
    // OK on an element without an action (a focused title) is consumed but changes nothing.
    hint.record(changed || (effective && (key !== "ok" || isControl(focus))));
    // An unused Back on the root belongs to the platform; other keys never scroll the page.
    if (effective || key !== "back") event.preventDefault();
  });

  app.restart();
  return {
    app,
    /** Hands the remote to another surface (the M1 probe) until `resume`. */
    pause() {
      paused = true;
      hint.reset();
      container.hidden = true;
    },
    resume() {
      paused = false;
      container.hidden = false;
      stack.top?.show();
    },
  };
}
