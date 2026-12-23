/** Only web artwork is drawn; any other scheme is ignored. */
export function safeArtwork(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

const WIDTH = 96;
const HEIGHT = 54;
/** Settle time before drawing, so holding an arrow does not decode every poster passed. */
const SETTLE_MS = 160;

/**
 * A soft light of the focused artwork behind a screen (Veilleuse). The image is drawn
 * once, small and blurred, on a canvas that CSS scales to the screen: changing it costs
 * one tiny draw and an opacity cross-fade, never a full-screen CSS blur.
 */
export class Ambient {
  readonly element: HTMLElement;
  private readonly layers: HTMLCanvasElement[];
  private front = 0;
  private wanted: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(className = "ambient") {
    this.element = document.createElement("div");
    this.element.className = className;
    this.element.setAttribute("aria-hidden", "true");
    this.layers = [0, 1].map(() => {
      const canvas = document.createElement("canvas");
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      return canvas;
    });
    this.element.append(...this.layers);
  }

  show(url: string | null | undefined) {
    const next = safeArtwork(url);
    if (next === this.wanted) return;
    this.wanted = next;
    clearTimeout(this.timer);
    if (!next) {
      this.layers.forEach((layer) => layer.classList.remove("is-shown"));
      return;
    }
    this.timer = setTimeout(() => this.draw(next), SETTLE_MS);
  }

  dispose() {
    clearTimeout(this.timer);
    this.wanted = null;
  }

  private draw(url: string) {
    const image = new Image();
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("load", () => {
      if (this.wanted !== url) return;
      const back = this.layers[1 - this.front];
      const context = back.getContext("2d");
      if (!context || !image.naturalWidth) return;
      // Cover the canvas, overscanned so the blurred edge never shows.
      const scale = Math.max(
        (WIDTH + 24) / image.naturalWidth,
        (HEIGHT + 24) / image.naturalHeight,
      );
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      context.clearRect(0, 0, WIDTH, HEIGHT);
      context.filter = "blur(5px)";
      context.drawImage(
        image,
        (WIDTH - width) / 2,
        (HEIGHT - height) / 2,
        width,
        height,
      );
      back.classList.add("is-shown");
      this.layers[this.front].classList.remove("is-shown");
      this.front = 1 - this.front;
    });
    // Artwork that fails to load clears the light, rather than leaving the last one up.
    image.addEventListener("error", () => {
      if (this.wanted !== url) return;
      this.layers.forEach((layer) => layer.classList.remove("is-shown"));
    });
    image.src = url;
  }
}
