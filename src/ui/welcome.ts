export function showWelcome(
  root: HTMLElement,
  version: string,
  buildMark?: string,
) {
  const title = document.createElement("h1");
  title.textContent = "Hello Sofaly";

  const release = document.createElement("p");
  release.textContent = `Version ${version}${buildMark ? ` (${buildMark})` : ""}`;

  root.append(title, release);
  root.tabIndex = 0;
  root.focus();
}
