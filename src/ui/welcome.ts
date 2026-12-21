export function showWelcome(
  root: HTMLElement,
  version: string,
  buildMark: string | undefined,
  onProbe: () => void,
) {
  const title = document.createElement("h1");
  title.textContent = "Sofaly";

  const release = document.createElement("p");
  release.textContent = `Version ${version}${buildMark ? ` (${buildMark})` : ""}`;

  const probe = document.createElement("button");
  probe.className = "action focusable";
  probe.textContent = "Tester le téléviseur";
  probe.addEventListener("click", onProbe);

  root.className = "welcome";
  root.replaceChildren(title, release, probe);
  probe.focus();
}
