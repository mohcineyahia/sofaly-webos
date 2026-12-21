// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { version } from "../../package.json";
import { replaceAccount } from "../store/account";
import { MemoryStorage } from "../store/memory-storage";
import { simulatedPlayback } from "./playback";
import { deviceStorage, startShell } from "./shell";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

function press(key: string, repeat = false) {
  const event = new KeyboardEvent("keydown", { key, repeat, cancelable: true });
  document.dispatchEvent(event);
  return event;
}

test.each([
  { mark: undefined, label: `Version ${version}` },
  { mark: "CI 42.1", label: `Version ${version} (CI 42.1)` },
])(
  "a blank start shows the signed-out root with $label",
  async ({ mark, label }) => {
    vi.stubEnv("VITE_BUILD_MARK", mark);
    const root = document.createElement("main");
    document.body.replaceChildren(root);

    await import("../main");

    expect(root.querySelector("h1")?.textContent).toBe("Sofaly");
    expect(root.querySelector("p")?.textContent).toBe(label);
    const signIn = root.querySelector("button");
    expect(signIn?.textContent).toBe("Se connecter");
    expect(document.activeElement).toBe(signIn);
  },
);

test("a saved account starts on Home", async () => {
  const storage = new MemoryStorage();
  await replaceAccount(
    storage,
    { server: "http://fake.invalid", username: "u", password: "p" },
    {
      verify: async () => ({ status: "confirmed" }),
      confirm: async () => true,
    },
  );
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage,
  });
  expect(app.account).not.toBeNull();
  expect(container.querySelector(".home")).not.toBeNull();
});

test("Back closes the simulated playback, and Back on the root stays with the platform", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  const root = document.activeElement;
  app.stack.push(simulatedPlayback(app, "Titre synthétique"));
  expect(container.textContent).toContain("Lecture simulée");

  expect(press("Escape").defaultPrevented).toBe(true);
  expect(app.stack.depth).toBe(1);
  expect(document.activeElement).toBe(root);
  expect(press("Escape").defaultPrevented).toBe(false);
  expect(press("ArrowDown").defaultPrevented).toBe(true);
});

test("a paused shell ignores the remote until resumed", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const shell = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  shell.app.stack.push(simulatedPlayback(shell.app, "Titre"));
  shell.pause();
  press("Escape");
  expect(shell.app.stack.depth).toBe(2);
  shell.resume();
  press("Escape");
  expect(shell.app.stack.depth).toBe(1);
});

test("a held Back closes one layer and never reaches the platform", () => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const { app } = startShell(container, {
    version: "1.0.0",
    buildMark: undefined,
    storage: new MemoryStorage(),
  });
  app.stack.push(simulatedPlayback(app, "Un"));
  app.stack.push(simulatedPlayback(app, "Deux"));
  press("Escape");
  expect(press("Escape", true).defaultPrevented).toBe(true);
  expect(press("Escape", true).defaultPrevented).toBe(true);
  expect(app.stack.depth).toBe(2);
});

test("webOS Back closes one layer per press and hands only the root's Back to the platform", () => {
  const platformBack = vi.fn();
  vi.stubGlobal("webOSSystem", { platformBack });
  try {
    const container = document.createElement("div");
    document.body.replaceChildren(container);
    const { app } = startShell(container, {
      version: "1.0.0",
      buildMark: undefined,
      storage: new MemoryStorage(),
    });
    app.stack.push(simulatedPlayback(app, "Un"));
    app.stack.push(simulatedPlayback(app, "Deux"));
    const back = () => {
      const event = new KeyboardEvent("keydown", {
        key: "Unidentified",
        keyCode: 461,
        cancelable: true,
      });
      document.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect([back(), back()]).toEqual([true, true]);
    expect(app.stack.depth).toBe(1);
    expect(platformBack).not.toHaveBeenCalled();
    expect(back()).toBe(true);
    expect(platformBack).toHaveBeenCalledOnce();
    expect(app.stack.depth).toBe(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a storage that refuses reads falls back to memory", () => {
  vi.stubGlobal("localStorage", {
    getItem() {
      throw new DOMException("denied", "SecurityError");
    },
  });
  try {
    expect(deviceStorage()).toBeInstanceOf(MemoryStorage);
  } finally {
    vi.unstubAllGlobals();
  }
});
