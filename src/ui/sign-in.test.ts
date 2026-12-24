// @vitest-environment happy-dom
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import {
  FAKE_ACCOUNTS,
  startFakeXtream,
  type FakeXtream,
} from "../../scripts/fake-xtream.mjs";
import { loadAccount } from "../store/account";
import { MemoryStorage } from "../store/memory-storage";
import { saveLocale, setLocale } from "./i18n";
import { startShell } from "./shell";

let fake: FakeXtream;
let container: HTMLElement;
const consoleCalls: unknown[][] = [];

beforeAll(async () => {
  fake = await startFakeXtream();
});
afterAll(() => fake.close());
beforeEach(() => {
  consoleCalls.length = 0;
  for (const method of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, method).mockImplementation((...args) => {
      consoleCalls.push(args);
    });
});
afterEach(() => {
  fake.override();
  vi.restoreAllMocks();
  // Nothing is logged, so no credential can reach a log.
  expect(consoleCalls).toEqual([]);
});

function press(key: string) {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key, cancelable: true }),
  );
}

function start(storage = new MemoryStorage()) {
  container = document.createElement("div");
  document.body.replaceChildren(container);
  const shell = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage,
  });
  return { ...shell, storage };
}

const focused = () => document.activeElement as HTMLElement;
const fields = () => [...container.querySelectorAll<HTMLElement>(".field")];
const keyButton = (text: string) =>
  [...container.querySelectorAll<HTMLElement>(".keyboard .key")].find(
    (key) => key.textContent === text,
  );
const dialogText = () =>
  container.querySelector(".dialog-message")?.textContent;
const dialogButtons = () =>
  [...container.querySelectorAll(".dialog-actions button")].map(
    (button) => button.textContent,
  );

/** Types through the on-screen keyboard, switching between letters and symbols. */
function fill(index: number, text: string) {
  fields()[index].focus();
  fields()[index].click();
  for (const char of text) {
    if (!keyButton(char))
      (keyButton("Symboles") ?? keyButton("Lettres"))?.click();
    const key = keyButton(char);
    if (!key) throw new Error(`no key for ${char}`);
    key.click();
  }
  press("Escape");
}

function openForm(storage?: MemoryStorage) {
  const shell = start(storage);
  press("Enter");
  return shell;
}

function fillAccount(username: string, password: string) {
  fill(0, fake.origin);
  fill(1, username);
  fill(2, password);
}

const submit = () => {
  const button = container.querySelector<HTMLElement>(".submit");
  button?.focus();
  button?.click();
};

test("the remote keyboard edits a concealed field; Back closes the keyboard, then the form", () => {
  const { app } = openForm();
  expect(container.querySelector(".sign-in h1")?.textContent).toBe("Connexion");
  expect(focused()).toBe(fields()[0]);

  press("ArrowDown");
  press("ArrowDown");
  press("Enter");
  expect(focused().textContent).toBe("1");
  press("ArrowRight");
  press("Enter");
  press("ArrowDown");
  press("Enter");
  expect(container.querySelector(".keyboard-preview")?.textContent).toBe("••");

  press("Escape");
  expect(container.querySelector(".keyboard")).toBeNull();
  expect(focused()).toBe(fields()[2]);
  expect(fields()[2].textContent).toContain("••");
  expect(container.textContent).not.toContain("2b");

  press("Escape");
  expect(app.stack.depth).toBe(1);
  expect(focused().textContent).toBe("Se connecter");
  press("Enter");
  expect(
    fields().every((field) => field.textContent?.includes("Non renseigné")),
  ).toBe(true);
});

test("submitting focuses the first missing or invalid field", () => {
  openForm();
  const error = () => container.querySelector('[role="alert"]')?.textContent;
  submit();
  expect(focused()).toBe(fields()[0]);
  expect(error()).toBe("Saisissez l'adresse du serveur.");

  fill(0, "ftp://fake.invalid");
  submit();
  expect(focused()).toBe(fields()[0]);
  expect(error()).toBe("Cette adresse de serveur n'est pas valide.");

  fields()[0].click();
  for (let i = 0; i < 18; i++) keyButton("Effacer")?.click();
  press("Escape");
  fill(0, "fake.invalid");
  fill(2, "x");
  submit();
  expect(focused()).toBe(fields()[1]);
  expect(error()).toBe("Saisissez le nom du compte.");
});

test("arrows follow native focus and keep their position across rows of different lengths", async () => {
  fake.override("get_vod_categories", { status: 503 });
  openForm();
  fields()[0].click();
  keyButton("j")?.focus();
  press("ArrowDown");
  expect(focused().textContent).toBe("t");
  keyButton("Terminé")?.focus();
  press("ArrowUp");
  expect(focused().textContent).toBe("@");
  keyButton("u")?.focus();
  press("ArrowDown");
  expect(focused().textContent).toBe("Maj");
  press("Escape");

  fillAccount(FAKE_ACCOUNTS.a.username, FAKE_ACCOUNTS.a.password);
  submit();
  await vi.waitFor(() =>
    expect(dialogButtons()).toEqual(["Réessayer", "Corriger"]),
  );
  container.querySelectorAll<HTMLElement>(".dialog-actions button")[1].focus();
  press("ArrowLeft");
  expect(focused().textContent).toBe("Réessayer");
});

test("a verified account is saved and opens Home", async () => {
  const { app, storage } = openForm();
  fillAccount(FAKE_ACCOUNTS.a.username, FAKE_ACCOUNTS.a.password);
  expect(container.textContent).not.toContain(FAKE_ACCOUNTS.a.password);
  submit();
  expect(dialogText()).toBe("Vérification de l'accès…");
  expect(focused().textContent).toBe("Annuler");

  await vi.waitFor(() =>
    expect(container.querySelector(".home")).not.toBeNull(),
  );
  expect(app.account?.account.username).toBe(FAKE_ACCOUNTS.a.username);
  expect(loadAccount(storage)?.account.server).toBe(fake.origin);
});

test.each([
  {
    case: "refused",
    password: "wrong-pass",
    setup: () => {},
    message: "Le serveur a refusé l'accès avec ces identifiants.",
    buttons: ["Corriger"],
  },
  {
    case: "unconfirmed",
    password: FAKE_ACCOUNTS.a.password,
    setup: () => {
      fake.override("get_vod_categories", { body: [] });
      fake.override("get_series_categories", { body: [] });
    },
    message:
      "Accès non confirmé : le serveur n'a pas renvoyé de catalogue exploitable.",
    buttons: ["Réessayer", "Corriger"],
  },
  {
    case: "unavailable",
    password: FAKE_ACCOUNTS.a.password,
    setup: () => fake.override("get_vod_categories", { status: 503 }),
    message: "Le serveur est injoignable pour le moment.",
    buttons: ["Réessayer", "Corriger"],
  },
])("a $case verification saves nothing and allows correction", async (row) => {
  row.setup();
  const { app, storage } = openForm();
  fillAccount(FAKE_ACCOUNTS.a.username, row.password);
  submit();
  await vi.waitFor(() => expect(dialogText()).toBe(row.message));
  expect(dialogButtons()).toEqual(row.buttons);
  expect(focused().textContent).toBe(row.buttons[0]);
  expect(storage.data.size).toBe(0);
  expect(app.account).toBeNull();

  press("ArrowRight");
  focused().click();
  expect(container.querySelector(".dialog")).toBeNull();
  expect(focused()).toBe(container.querySelector(".submit"));
});

test("Back during verification cancels it, and the late reply changes nothing", async () => {
  fake.override("get_vod_categories", { delayMs: 200 });
  const { app, storage } = openForm();
  fillAccount(FAKE_ACCOUNTS.a.username, FAKE_ACCOUNTS.a.password);
  submit();
  press("Escape");
  expect(container.querySelector(".dialog")).toBeNull();
  expect(focused()).toBe(container.querySelector(".submit"));

  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(container.querySelector(".sign-in")).not.toBeNull();
  expect(storage.data.size).toBe(0);
  expect(app.account).toBeNull();
});

test("a failed save after a refusal says the saved account is kept", async () => {
  const storage = new MemoryStorage();
  const { app } = start(storage);
  press("Enter");
  fillAccount(FAKE_ACCOUNTS.a.username, FAKE_ACCOUNTS.a.password);
  submit();
  await vi.waitFor(() => expect(app.account).not.toBeNull());
  app.signOut({ refused: true });
  storage.failWrites = true;

  press("Enter");
  fillAccount(FAKE_ACCOUNTS.b.username, FAKE_ACCOUNTS.b.password);
  submit();
  await vi.waitFor(() => expect(dialogButtons()).toContain("Remplacer"));
  [...container.querySelectorAll<HTMLElement>(".dialog-actions button")]
    .find((button) => button.textContent === "Remplacer")
    ?.click();
  await vi.waitFor(() =>
    expect(dialogText()).toBe(
      "Le compte n'a pas pu être enregistré sur ce téléviseur. Le compte actuel est conservé.",
    ),
  );
  expect(app.account).toBeNull();
  expect(loadAccount(storage)?.account.username).toBe(FAKE_ACCOUNTS.a.username);
});

test("a failed save is reported and nothing is presented as configured", async () => {
  const storage = new MemoryStorage();
  storage.failWrites = true;
  const { app } = openForm(storage);
  fillAccount(FAKE_ACCOUNTS.a.username, FAKE_ACCOUNTS.a.password);
  submit();
  await vi.waitFor(() =>
    expect(dialogText()).toBe(
      "Le compte n'a pas pu être enregistré sur ce téléviseur. Aucun compte n'est configuré.",
    ),
  );
  expect(dialogButtons()).toEqual(["Réessayer", "Corriger"]);
  expect(app.account).toBeNull();
  expect(container.querySelector(".home")).toBeNull();

  storage.failWrites = false;
  focused().click();
  await vi.waitFor(() =>
    expect(container.querySelector(".home")).not.toBeNull(),
  );
});

test("in English, the sign-in form and its keyboard keys are in English", () => {
  const storage = new MemoryStorage();
  // The shell applies the TV's saved interface language when it starts.
  saveLocale(storage, "en");
  try {
    openForm(storage);
    expect(container.querySelector(".sign-in h1")?.textContent).toBe("Sign in");
    expect(container.querySelector(".submit")?.textContent).toBe("Sign in");
    expect(fields()[0].querySelector(".field-label")?.textContent).toBe(
      "Server address",
    );
    expect(fields()[0].querySelector(".field-value")?.textContent).toBe(
      "Not filled in",
    );
    fields()[0].click();
    expect(keyButton("Done")).toBeDefined();
    expect(keyButton("Terminé")).toBeUndefined();
  } finally {
    setLocale("fr");
  }
});
