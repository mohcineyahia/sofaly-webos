// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { version } from "../../package.json";

test("startup focuses the greeting and shows the package version", async () => {
  const root = document.createElement("main");
  document.body.append(root);

  await import("../main");

  expect(root.querySelector("h1")?.textContent).toBe("Hello Sofaly");
  expect(root.querySelector("p")?.textContent).toBe(`Version ${version}`);
  expect(document.activeElement).toBe(root);
  expect(root.tabIndex).toBe(0);
});
