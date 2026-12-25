import type { Movie, Series } from "../api/catalog";
import { messages } from "./i18n";
import { nameContent } from "./names";
import { setProgress } from "./progress";

export type Title = Movie | Series;

const text = messages({ untitled: "Sans titre" }, { untitled: "Untitled" });

export function titleName(title: Title): string {
  return title.name ?? text().untitled;
}

/**
 * Poster addresses that failed to load, kept by the screen so a redrawn tile shows the
 * placeholder at once instead of asking for the broken image again. Keyed by address:
 * movie and series IDs share one namespace on Home.
 */
export type MissingArt = Set<string>;

/** A 2:3 poster, or the title on a quiet surface when there is none or it fails. */
export function posterArt(title: Title, missing: MissingArt): HTMLElement {
  const art = document.createElement("span");
  art.className = "poster";
  const placeholder = () => {
    const text = document.createElement("span");
    text.className = "poster-placeholder";
    text.textContent = titleName(title);
    return text;
  };
  const address = title.poster;
  if (!address || missing.has(address)) {
    art.append(placeholder());
    return art;
  }
  const image = document.createElement("img");
  image.alt = "";
  image.decoding = "async";
  image.loading = "lazy";
  image.referrerPolicy = "no-referrer";
  image.addEventListener(
    "error",
    () => {
      missing.add(address);
      // Only the image goes: a progress bar laid on the poster stays.
      image.replaceWith(placeholder());
    },
    { once: true },
  );
  image.src = address;
  art.append(image);
  return art;
}

export function posterMarquee(tile: HTMLButtonElement): void {
  const label = tile.querySelector<HTMLElement>(".tile-label");
  if (!label) return;
  let timer: number | undefined;

  const stop = () => {
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
    label.classList.remove("is-marquee");
  };

  const start = () => {
    stop();
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (media?.matches) return;
    const overflow = label.scrollWidth - label.clientWidth;
    if (overflow <= 0) return;
    label.style.setProperty("--marquee-distance", `${overflow}px`);
    timer = window.setTimeout(() => {
      timer = undefined;
      label.classList.add("is-marquee");
    }, 1000);
  };

  tile.addEventListener("focus", start);
  tile.addEventListener("blur", stop);
}

/** A focusable poster with its name below; OK (click) opens it. */
export function posterTile(
  title: Title,
  missing: MissingArt,
  open: () => void,
  note?: string,
  /** Watched share drawn along the poster's bottom edge. */
  progress?: number,
): HTMLButtonElement {
  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = "tile focusable";
  const art = posterArt(title, missing);
  art.setAttribute("aria-hidden", "true");
  setProgress(art, progress);
  const label = document.createElement("span");
  label.className = "tile-label";
  const text = document.createElement("span");
  text.className = "tile-label-inner";
  text.append(...nameContent(titleName(title)));
  label.append(text);
  tile.append(art, label);
  if (note) {
    const caption = document.createElement("span");
    caption.className = "tile-label tile-note";
    caption.textContent = note;
    tile.append(caption);
  }
  tile.addEventListener("click", open);
  posterMarquee(tile);
  return tile;
}
