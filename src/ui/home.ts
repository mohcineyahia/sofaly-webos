import { versionLabel, type App } from "./app";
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
  openSearch?: (app: App) => Screen;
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
  const title = document.createElement("h1");
  title.textContent = "Sofaly";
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
  secondaryRow.append(account);
  const search = action("Rechercher", () =>
    open(options.openSearch?.(app) ?? placeholder(app, "Rechercher")),
  );
  search.classList.add("home-entry");
  const languages = action("Langues", () =>
    open(options.openLanguages?.(app) ?? placeholder(app, "Langues")),
  );
  languages.classList.add("home-entry");
  secondaryRow.append(search, languages);

  const footer = document.createElement("p");
  footer.className = "caption home-version";
  footer.textContent = versionLabel(app);

  element.append(header, sectionRow, secondaryRow, footer);

  const sections = new FocusList(sectionButtons);
  const secondary = new FocusList([account, search, languages]);
  let row: FocusList = sections;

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
        mark();
      }),
    );
  }

  return {
    element,
    show: () => enter(row),
    handleKey(key) {
      switch (key) {
        case "left":
          return row.move(-1);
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
