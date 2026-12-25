import type { Release } from "../api/releases";
import { isNewer } from "../api/releases";
import { scopeKey, verifyAccess, type StorageLike } from "../store/account";
import { CACHE_BUDGET_BYTES } from "../store/cache";
import type { App } from "./app";
import { locale, messages } from "./i18n";
import { action, type Screen } from "./stack";

const text = messages(
  {
    title: "Diagnostic",
    caption: "L'état de Sofaly sur ce téléviseur.",
    server: "Serveur",
    account: "Compte",
    version: "Version",
    catalog: "Catalogue",
    storage: "Stockage",
    checking: "Vérification…",
    reachable: "Joignable",
    unreachable: "Injoignable",
    active: "Actif",
    refused: "Refusé par le serveur",
    unconfirmed: "Non confirmé",
    unknown: "Inconnu",
    refreshed: (when: string) => `Actualisé le ${when}`,
    never: "Pas encore chargé",
    used: (total: string, catalog: string, budget: string) =>
      `${total} · catalogue ${catalog} sur ${budget}`,
    memoryOnly: "En mémoire seulement : rien n'est conservé à la fermeture",
    kilo: "Ko",
    mega: "Mo",
    update: (version: string) => `Sofaly ${version} est disponible.`,
    updateHow: "Pour l'installer, lancez sur le PC, dans le dépôt :",
    check: "Vérifier à nouveau",
  },
  {
    title: "Diagnostics",
    caption: "How Sofaly is doing on this TV.",
    server: "Server",
    account: "Account",
    version: "Version",
    catalog: "Catalog",
    storage: "Storage",
    checking: "Checking…",
    reachable: "Reachable",
    unreachable: "Unreachable",
    active: "Active",
    refused: "Refused by the server",
    unconfirmed: "Not confirmed",
    unknown: "Unknown",
    refreshed: (when: string) => `Refreshed ${when}`,
    never: "Not loaded yet",
    used: (total: string, catalog: string, budget: string) =>
      `${total} · catalog ${catalog} of ${budget}`,
    memoryOnly: "In memory only: nothing is kept after closing",
    kilo: "KB",
    mega: "MB",
    update: (version: string) => `Sofaly ${version} is available.`,
    updateHow: "To install it, run on the PC, in the repository:",
    check: "Check again",
  },
);

let encoder: TextEncoder | null = null;

/** Serialized UTF-8 bytes of Sofaly's keys, in total and for the active account's catalog cache. */
export function storageUse(
  storage: StorageLike,
  scope: string,
): { total: number; catalog: number } | null {
  encoder ??= new TextEncoder();
  const cache = scopeKey(scope, "cache.");
  let total = 0;
  let catalog = 0;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith("sofaly.")) continue;
      const size =
        encoder.encode(key).length +
        encoder.encode(storage.getItem(key) ?? "").length;
      total += size;
      if (key.startsWith(cache)) catalog += size;
    }
  } catch {
    return null;
  }
  return { total, catalog };
}

function size(bytes: number): string {
  const tag = locale() === "fr" ? "fr-FR" : "en-GB";
  const mega = bytes >= 1024 * 1024;
  const value = bytes / (mega ? 1024 * 1024 : 1024);
  const number = new Intl.NumberFormat(tag, {
    maximumFractionDigits: mega ? 1 : 0,
  }).format(bytes > 0 && value < 1 ? 1 : value);
  return `${number} ${mega ? text().mega : text().kilo}`;
}

function when(time: number): string {
  return new Intl.DateTimeFormat(locale() === "fr" ? "fr-FR" : "en-GB", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(time);
}

/** The PC command that installs a release on the TV (docs/INSTALL_ON_TV.md). */
export function installCommand(release: Release): string {
  return `npm run install:release -- ${release.tag}`;
}

type State = "ok" | "ko" | "pending" | "neutral";

/**
 * Diagnostic screen (M7): whether the server answers and accepts the account, the installed
 * build, the last catalog refresh, storage use and a newer release. Nothing here shows the
 * server address or credentials. Check again repeats both network checks.
 */
export function diagnostic(app: App): Screen {
  if (!app.account) throw new Error("No configured account");
  const active = app.account;
  const element = document.createElement("section");
  element.className = "screen diagnostic";
  const title = document.createElement("h1");
  title.textContent = text().title;
  const caption = document.createElement("p");
  caption.className = "caption";
  caption.textContent = text().caption;

  const facts = document.createElement("dl");
  facts.className = "diagnostic-facts";
  const fact = (name: string) => {
    const row = document.createElement("div");
    row.className = "diagnostic-fact";
    const term = document.createElement("dt");
    term.textContent = name;
    const value = document.createElement("dd");
    row.append(term, value);
    facts.append(row);
    return (content: string, state: State = "neutral") => {
      value.textContent = content;
      value.dataset.state = state;
    };
  };
  const server = fact(text().server);
  const account = fact(text().account);
  fact(text().version)(
    app.buildMark ? `${app.version} (${app.buildMark})` : app.version,
  );
  const catalog = fact(text().catalog);
  const storage = fact(text().storage);

  const update = document.createElement("div");
  update.className = "diagnostic-update";
  update.setAttribute("role", "status");
  update.hidden = true;

  const check = action(text().check, () => run(true));
  check.classList.add("diagnostic-check");
  element.append(title, caption, facts, update, check);

  let controller: AbortController | null = null;

  function local() {
    const refreshed = app.library().lastRefresh();
    catalog(
      refreshed === null ? text().never : text().refreshed(when(refreshed)),
    );
    if (app.persistent === false) {
      storage(text().memoryOnly);
      return;
    }
    const use = storageUse(app.storage, active.scope);
    storage(
      use
        ? text().used(
            size(use.total),
            size(use.catalog),
            size(CACHE_BUDGET_BYTES),
          )
        : text().unknown,
    );
  }

  function showRelease(release: Release | null) {
    if (!release || !isNewer(release.version, app.version)) {
      update.hidden = true;
      update.replaceChildren();
      return;
    }
    const headline = document.createElement("p");
    headline.className = "diagnostic-update-title";
    headline.textContent = text().update(release.version);
    const how = document.createElement("p");
    how.className = "caption";
    how.textContent = text().updateHow;
    const command = document.createElement("code");
    command.className = "diagnostic-command";
    command.textContent = installCommand(release);
    update.replaceChildren(headline, how, command);
    update.hidden = false;
  }

  function run(refresh: boolean) {
    controller?.abort();
    const current = new AbortController();
    controller = current;
    local();
    server(text().checking, "pending");
    account(text().checking, "pending");
    void verifyAccess(active.account, { signal: current.signal }).then(
      (result) => {
        if (controller !== current) return;
        if (result.status === "canceled") return;
        if (result.status === "unavailable") {
          server(text().unreachable, "ko");
          account(text().unknown);
          return;
        }
        server(text().reachable, "ok");
        if (result.status === "confirmed") account(text().active, "ok");
        else if (result.status === "refused") account(text().refused, "ko");
        else account(text().unconfirmed);
        // The catalog may have been refreshed meanwhile by another screen.
        local();
      },
    );
    void app.latestRelease?.(refresh).then((release) => {
      if (controller === current) showRelease(release);
    });
  }

  run(false);
  return {
    element,
    show: () => check.focus(),
    handleKey: () => false,
    dispose() {
      controller?.abort();
      controller = null;
    },
  };
}
