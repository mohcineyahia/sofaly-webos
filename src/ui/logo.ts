import mark from "./brand/sofaly-mark.svg?raw";

/**
 * The Sofaly sofa mark, the same symbol as the webOS app icon (src/ui/brand). It is
 * decorative: the wordmark or the surrounding label names the app.
 */
export function brandMark(): SVGElement {
  const template = document.createElement("template");
  template.innerHTML = mark.replace(/>\s+</g, "><").trim();
  const svg = template.content.firstElementChild as SVGElement;
  svg.classList.add("brand-mark");
  return svg;
}

/** A heading with the mark and the "Sofaly" wordmark. */
export function brandTitle(className = "brand"): HTMLHeadingElement {
  const title = document.createElement("h1");
  title.className = className;
  const word = document.createElement("span");
  word.className = "brand-word";
  word.textContent = "Sofaly";
  title.append(brandMark(), word);
  return title;
}
