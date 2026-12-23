import type { Movie, Series } from "../api/catalog";
import { nameContent } from "./names";

export type Title = Movie | Series;

export function titleName(title: Title): string {
  return title.name ?? "Sans titre";
}

/**
 * Titles whose poster failed to load, kept by the screen so a redrawn tile shows the
 * placeholder at once instead of asking for the broken image again.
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
  if (!title.poster || missing.has(title.id)) {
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
      missing.add(title.id);
      art.replaceChildren(placeholder());
    },
    { once: true },
  );
  image.src = title.poster;
  art.append(image);
  return art;
}

/** A focusable poster with its name below; OK (click) opens it. */
export function posterTile(
  title: Title,
  missing: MissingArt,
  open: () => void,
): HTMLButtonElement {
  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = "tile focusable";
  const label = document.createElement("span");
  label.className = "tile-label";
  label.append(...nameContent(titleName(title)));
  tile.append(posterArt(title, missing), label);
  tile.addEventListener("click", open);
  return tile;
}
