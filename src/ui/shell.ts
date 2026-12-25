import {
  isRefused,
  loadAccount,
  markRefused,
  type StorageLike,
} from "../store/account";
import { CatalogCache } from "../store/cache";
import { Library } from "../store/library";
import { MemoryStorage } from "../store/memory-storage";
import type { Movie, Ref, Series } from "../api/catalog";
import type { Release } from "../api/releases";
import { account } from "./account";
import type { App } from "./app";
import { continueWatching } from "./continue-watching";
import { diagnostic } from "./diagnostic";
import { favoritesRow } from "./favorites";
import { BlockageHint } from "./hint";
import { home, type Section } from "./home";
import { readLocale, setLocale } from "./i18n";
import { toKey } from "./keys";
import { languages } from "./languages";
import { movieDetail } from "./movie";
import { favoritesScreen, historyScreen } from "./personal";
import { section } from "./section";
import { seriesDetail } from "./series";
import { signedOut } from "./signed-out";
import { ScreenStack, type Screen } from "./stack";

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

type PlatformBridge = { platformBack?: () => void };

/**
 * Hands Back to webOS (the quit prompt on webOS 6+, as webOSTV.js `platformBack` does).
 * Returns false outside webOS, where the browser keeps its default.
 */
function platformBack(view: Window | null): boolean {
  const bridges = view as {
    webOSSystem?: PlatformBridge;
    PalmSystem?: PlatformBridge;
  } | null;
  const bridge = [bridges?.webOSSystem, bridges?.PalmSystem].find(
    (candidate) => typeof candidate?.platformBack === "function",
  );
  if (!bridge) return false;
  bridge.platformBack!();
  return true;
}

/** Whether `element` takes typed text. */
function isTextEntry(element: Element | null): boolean {
  return (
    element instanceof HTMLInputElement &&
    ["text", "search"].includes(element.type) &&
    !element.readOnly
  );
}

/** Whether OK on `element` can run an action: a button, link, form field or slider. */
function isControl(element: Element | null): boolean {
  return (
    element !== null &&
    (["BUTTON", "A", "INPUT", "SELECT", "TEXTAREA"].includes(element.tagName) ||
      element.getAttribute("role") === "slider") &&
    !element.hasAttribute("disabled")
  );
}

export interface ShellOptions {
  version: string;
  buildMark: string | undefined;
  storage: StorageLike;
  /** False when `storage` is the in-memory fallback; defaults to true. */
  persistent?: boolean;
  /** Reads the latest published release; without it the app never contacts GitHub. */
  fetchLatestRelease?: () => Promise<Release | null>;
}

/** Home -> section -> detail: a movie opens its detail, a series its seasons. */
function openTitle(app: App, kind: Section, title: Movie | Series): Screen {
  return kind === "movies"
    ? movieDetail(app, title as Movie)
    : seriesDetail(app, title as Series);
}

function openSection(app: App, kind: Section, category?: Ref | null): Screen {
  return section(app, kind, {
    open: (title) => openTitle(app, kind, title),
    category,
    openSection,
    openAccount: account,
    openLanguages: languages,
  });
}

/**
 * Starts the interface in `container`: Home for a saved account, otherwise the signed-out
 * root. One key listener routes the remote to the top layer.
 */
export function startShell(container: HTMLElement, options: ShellOptions) {
  setLocale(readLocale(options.storage));
  const stack = new ScreenStack(container);
  let library: { scope: string; value: Library } | null = null;
  const saved = loadAccount(options.storage);
  // A refused account stays signed out across relaunches until Retry confirms it again.
  const refused = saved !== null && isRefused(options.storage, saved.scope);
  const { fetchLatestRelease } = options;
  let release: Promise<Release | null> | null = null;
  const app: App = {
    stack,
    storage: options.storage,
    version: options.version,
    buildMark: options.buildMark,
    persistent: options.persistent ?? true,
    ...(fetchLatestRelease
      ? {
          latestRelease(refresh = false) {
            if (refresh || !release) release = fetchLatestRelease();
            return release;
          },
        }
      : {}),
    account: refused ? null : saved,
    library() {
      const active = app.account;
      if (!active) throw new Error("No configured account");
      if (library?.scope !== active.scope) {
        library?.value.close();
        library = {
          scope: active.scope,
          value: new Library(
            active.account,
            new CatalogCache(options.storage, active.scope),
            {},
            options.persistent ?? true,
          ),
        };
      }
      return library.value;
    },
    restart() {
      if (library && library.scope !== app.account?.scope) {
        library.value.close();
        library = null;
      }
      stack.reset(
        app.account
          ? home(app, {
              open: (kind, title) => openTitle(app, kind, title),
              openSection,
              openAccount: account,
              openLanguages: languages,
              openDiagnostic: diagnostic,
              openHistory: (app) =>
                historyScreen(app, (kind, title) =>
                  openTitle(app, kind, title),
                ),
              openFavorites: (app) =>
                favoritesScreen(app, (kind, title) =>
                  openTitle(app, kind, title),
                ),
              personal: (shelves) => [
                continueWatching(app, shelves, (kind, title) =>
                  openTitle(app, kind, title),
                ),
                favoritesRow(app, shelves),
              ],
            })
          : signedOut(app),
      );
    },
    sessionRefused() {
      // Only this session forgets the account; its stored record and data stay.
      if (!app.account) return;
      markRefused(options.storage, app.account.scope);
      app.signOut({ refused: true });
    },
    signOut(screenOptions) {
      library?.value.close();
      library = null;
      app.account = null;
      stack.reset(signedOut(app, screenOptions));
    },
  };

  let paused = false;
  const hint = new BlockageHint();
  container.append(hint.element);
  container.ownerDocument.addEventListener("keydown", (event) => {
    // A shell whose container left the page (tests start several) no longer owns the remote.
    if (paused || !container.isConnected) return;
    const key = toKey(event);
    if (!key) return;
    const focus = container.ownerDocument.activeElement;
    // In a text input, erasing, OK and the caret keys edit the text (the TV's keyboard
    // sends Backspace and Enter too); Up, Down and Back still move between controls.
    if (
      isTextEntry(focus) &&
      (event.key === "Backspace" ||
        event.keyCode === 8 ||
        key === "ok" ||
        key === "left" ||
        key === "right")
    )
      return;
    // A held Back or OK repeats; only the physical press counts, so one press closes or
    // opens exactly one layer. Arrows keep repeating to scroll.
    if (event.repeat && (key === "back" || key === "ok")) {
      event.preventDefault();
      return;
    }
    const top = stack.top;
    const effective = stack.handleKey(key, event.repeat);
    const changed =
      container.ownerDocument.activeElement !== focus || stack.top !== top;
    // OK on an element without an action (a focused title) is consumed but changes nothing.
    hint.record(changed || (effective && (key !== "ok" || isControl(focus))));
    // An unused Back on the root belongs to the platform: with disableBackHistoryAPI the
    // app must ask for it (quit prompt on webOS 6+). Other keys never scroll the page.
    if (!effective && key === "back") {
      if (platformBack(container.ownerDocument.defaultView))
        event.preventDefault();
      return;
    }
    event.preventDefault();
  });

  if (refused) stack.reset(signedOut(app, { refused: true }));
  else app.restart();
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
