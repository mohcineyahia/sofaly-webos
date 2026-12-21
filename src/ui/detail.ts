import { XtreamError } from "../api/errors";
import type { Account } from "../api/xtream";
import type { App } from "./app";
import type { Screen } from "./stack";
import { StatusView, failureMessage, isRecoverable } from "./status";
import "./detail.css";

export function detailView(kind: "Film" | "Série", title: string) {
  const element = document.createElement("section");
  element.className = "screen title-detail";
  const backdrop = document.createElement("div");
  backdrop.className = "detail-backdrop";
  const poster = document.createElement("div");
  poster.className = "detail-poster";
  const body = document.createElement("div");
  body.className = "detail-body";
  const summary = document.createElement("header");
  summary.className = "detail-summary";
  const label = document.createElement("p");
  label.className = "caption";
  label.textContent = kind;
  const heading = document.createElement("h1");
  heading.textContent = title;
  summary.append(label, heading);
  const controls = document.createElement("div");
  controls.className = "detail-controls";
  const status = new StatusView();
  controls.append(status.element);
  body.append(summary, controls);
  element.append(backdrop, poster, body);

  function image(target: HTMLElement, url: string | null) {
    target.replaceChildren();
    if (!url) return;
    const img = document.createElement("img");
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => img.remove(), { once: true });
    img.src = url;
    target.append(img);
  }

  return {
    element,
    summary,
    heading,
    controls,
    status,
    artwork: (cover: string | null, background = cover) => {
      image(poster, cover);
      image(backdrop, background);
    },
  };
}

export function detailRequest<T>(
  app: App,
  screen: Screen,
  status: StatusView,
  read: (account: Account, signal: AbortSignal) => Promise<T>,
  render: (result: T) => void,
  fallback?: (error: unknown) => boolean,
) {
  const active = app.account;
  let controller: AbortController | undefined;
  const leave = () => app.stack.dismiss(screen);

  function fail(error: unknown) {
    if (
      error instanceof XtreamError &&
      error.kind === "refused" &&
      active &&
      app.account === active
    ) {
      app.sessionRefused();
      return;
    }
    if (fallback?.(error)) return;
    status.set({
      kind: "error",
      message: failureMessage(error),
      retry: isRecoverable(error) ? () => void start() : undefined,
      leave,
    });
  }

  async function start() {
    if (!active || active !== app.account) {
      fail(new XtreamError("refused"));
      if (app.stack.isTop(screen)) screen.show();
      return;
    }
    controller?.abort();
    const request = new AbortController();
    controller = request;
    const current = () =>
      !request.signal.aborted &&
      app.account === active &&
      app.stack.contains(screen);
    status.set({ kind: "loading", cancel: leave });
    status.focus();
    try {
      const result = await read(active.account, request.signal);
      if (!current()) return;
      status.set(null);
      render(result);
    } catch (error) {
      if (!current()) return;
      fail(error);
    }
    if (app.stack.isTop(screen)) screen.show();
  }

  return {
    start,
    dispose: () => controller?.abort(),
  };
}
