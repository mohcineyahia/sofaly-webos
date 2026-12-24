import type { Movie, Series } from "../api/catalog";
import { nameContent } from "./names";

export type Title = Movie | Series;

export function titleName(title: Title): string {
  return title.name ?? "Sans titre";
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
      art.replaceChildren(placeholder());
    },
    { once: true },
  );
  image.src = address;
  art.append(image);
  return art;
}

/** A focusable poster with its name below; OK (click) opens it. */
export function posterTile(
  title: Title,
  missing: MissingArt,
  open: () => void,
  note?: string,
): HTMLButtonElement {
  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = "tile focusable";
  const art = posterArt(title, missing);
  art.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.className = "tile-label";
  label.append(...nameContent(titleName(title)));
  tile.append(art, label);
  if (note) {
    const caption = document.createElement("span");
    caption.className = "tile-label tile-note";
    caption.textContent = note;
    tile.append(caption);
  }
  tile.addEventListener("click", open);
  return tile;
}
