export function showWelcome(
  root: HTMLElement,
  version: string,
  buildMark?: string,
) {
  const title = document.createElement("h1");
  title.textContent = "Sofaly";

  const release = document.createElement("p");
  release.textContent = `Version ${version}${buildMark ? ` (${buildMark})` : ""}`;

  root.className = "welcome focusable";
  root.append(title, release);
  root.tabIndex = 0;
  root.focus();
}
