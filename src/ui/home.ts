import { versionLabel, type App } from "./app";
import { brandTitle } from "./logo";
import { Rail } from "./rail";
import { action, FocusList, type Screen } from "./stack";

export type Section = "movies" | "series";

/**
 * Where Home's entries lead. The catalog and account screens are wired in by the caller;
 * a missing destination opens a short placeholder that names the entry.
 */
export interface HomeOptions {
  /** Opens the section's category strip at All. */
  openSection?: (app: App, section: Section) => Screen;
  openAccount?: (app: App) => Screen;
  openLanguages?: (app: App) => Screen;
  /** Artwork shown blurred behind the entries; only http(s) addresses are used. */
  backdrop?: string;
}

const SECTIONS: { section: Section; label: string }[] = [
  { section: "movies", label: "Films" },
  { section: "series", label: "Séries" },
];

/**
 * Signed-in root (U1, R2): Movies and Series on the main row, secondary entries below.
 * The screen keeps its own focus, so returning from a child restores the initiating entry.
 */
export function home(app: App, options: HomeOptions = {}): Screen {
  const element = document.createElement("section");
  element.className = "screen home";

  const backdrop = safeArtwork(options.backdrop);
  if (backdrop) {
    const art = document.createElement("div");
    art.className = "home-backdrop";
    art.style.backgroundImage = `url(${JSON.stringify(backdrop)})`;
    element.append(art);
  }

  const header = document.createElement("header");
  header.className = "home-header";
  const title = brandTitle();
  header.append(title);

  const open = (screen: Screen) => app.stack.push(screen);

  const sectionButtons = SECTIONS.map(({ section, label }) => {
    const button = action(label, () =>
      open(options.openSection?.(app, section) ?? placeholder(app, label)),
    );
    button.classList.add("home-section");
    return button;
  });
  const sectionRow = document.createElement("nav");
  sectionRow.className = "home-sections";
  sectionRow.setAttribute("aria-label", "Rubriques");
  sectionRow.append(...sectionButtons);

  const account = action("Compte", () =>
    open(options.openAccount?.(app) ?? placeholder(app, "Compte")),
  );
  account.classList.add("home-entry");
  const secondaryRow = document.createElement("nav");
  secondaryRow.className = "home-secondary";
  secondaryRow.setAttribute("aria-label", "Autres entrées");
  const languages = action("Langues", () =>
    open(options.openLanguages?.(app) ?? placeholder(app, "Langues")),
  );
  languages.classList.add("home-entry");
  secondaryRow.append(account, languages);

  const footer = document.createElement("p");
  footer.className = "caption home-version";
  footer.textContent = versionLabel(app);

  element.append(header, sectionRow, secondaryRow, footer);

  const sections = new FocusList(sectionButtons);
  const secondary = new FocusList([account, languages]);
  let row: FocusList = sections;
  let inMenu = false;

  const rail = new Rail({
    place: "home",
    entries: ["home", "movies", "series", "account", "languages"],
    go(destination) {
      if (destination === "home") enter(row);
      else if (destination === "movies" || destination === "series")
        open(
          options.openSection?.(app, destination) ??
            placeholder(app, destination === "movies" ? "Films" : "Séries"),
        );
      else if (destination === "account")
        open(options.openAccount?.(app) ?? placeholder(app, "Compte"));
      else if (destination === "languages")
        open(options.openLanguages?.(app) ?? placeholder(app, "Langues"));
    },
  });
  element.append(rail.element);
  rail.element.addEventListener("focusin", () => (inMenu = true));

  const mark = () =>
    // The section to return to stays marked while the focus is in the secondary row.
    sectionButtons.forEach((button, index) =>
      button.classList.toggle(
        "is-current",
        row === secondary && index === sections.index,
      ),
    );

  const enter = (next: FocusList) => {
    row = next;
    mark();
    row.focus();
  };

  // Focus can also move natively (Tab on a PC); keep the remembered entry in step with it.
  for (const list of [sections, secondary]) {
    list.items.forEach((item, index) =>
      item.addEventListener("focus", () => {
        row = list;
        list.index = index;
        inMenu = false;
        mark();
      }),
    );
  }

  return {
    element,
    show: () => (inMenu ? rail.focus() : enter(row)),
    handleKey(key) {
      if (inMenu) {
        if (key === "up" || key === "down")
          return rail.move(key === "up" ? -1 : 1);
        // Right or Back closes the menu (one layer per Back); Home's own Back is the platform's.
        if (key === "right" || key === "back") {
          enter(row);
          return true;
        }
        return false;
      }
      switch (key) {
        case "left":
          if (row.move(-1)) return true;
          rail.focusCurrent();
          return true;
        case "right":
          return row.move(1);
        case "down":
          if (row !== sections) return false;
          enter(secondary);
          return true;
        case "up":
          if (row !== secondary) return false;
          enter(sections);
          return true;
        default:
          return false;
      }
    },
  };
}

function safeArtwork(address: string | undefined): string | null {
  if (!address) return null;
  try {
    const url = new URL(address);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** Stand-in for an entry whose screen is not wired yet. */
function placeholder(app: App, label: string): Screen {
  const element = document.createElement("section");
  element.className = "screen home-placeholder";
  const heading = document.createElement("h1");
  heading.textContent = label;
  const note = document.createElement("p");
  note.textContent = "Cette rubrique arrive avec la prochaine version.";
  const back = action("Retour", () => app.stack.dismiss(screen));
  element.append(heading, note, back);
  const screen: Screen = {
    element,
    show: () => back.focus(),
    handleKey: () => false,
  };
  return screen;
}
