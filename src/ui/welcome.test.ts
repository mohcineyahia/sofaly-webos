// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { version } from "../../package.json";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

test.each([
  { mark: undefined, label: `Version ${version}` },
  { mark: "CI 42.1", label: `Version ${version} (CI 42.1)` },
  { mark: "CI 42.2", label: `Version ${version} (CI 42.2)` },
])(
  "startup focuses the probe action and shows $label",
  async ({ mark, label }) => {
    vi.stubEnv("VITE_BUILD_MARK", mark);
    const root = document.createElement("main");
    document.body.replaceChildren(root);

    await import("../main");

    expect(root.querySelector("h1")?.textContent).toBe("Sofaly");
    expect(root.querySelector("p")?.textContent).toBe(label);
    const action = root.querySelector("button");
    expect(action?.textContent).toBe("Tester le téléviseur");
    expect(document.activeElement).toBe(action);
  },
);
