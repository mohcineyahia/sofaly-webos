/**
 * A thin watched-progress bar laid along the bottom of `host`, or removed when the share
 * is unknown. Decorative: the resume prompt states the saved position in words.
 */
export function setProgress(host: HTMLElement, share: number | undefined) {
  let bar = host.querySelector<HTMLElement>(":scope > .watch-progress");
  host.classList.toggle("has-progress", share !== undefined);
  if (share === undefined) {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement("span");
    bar.className = "watch-progress";
    bar.setAttribute("aria-hidden", "true");
    bar.append(document.createElement("span"));
    host.append(bar);
  }
  const fill = bar.firstElementChild as HTMLElement;
  fill.className = "watch-progress-fill";
  fill.style.width = `${Math.round(Math.max(0, Math.min(1, share)) * 1000) / 10}%`;
}
