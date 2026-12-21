import { XtreamError } from "../api/errors";
import { action } from "./stack";

export type Status =
  | { kind: "loading"; message?: string; cancel: () => void }
  | { kind: "error"; message: string; retry?: () => void; leave: () => void }
  | { kind: "notice"; message: string };

/**
 * Shared French status block (U2): loading focuses Cancel, a recoverable error offers Retry
 * for the same target and an unrecoverable one offers Return. A notice has no action, so
 * focus stays where the screen keeps it.
 */
export class StatusView {
  readonly element = document.createElement("div");
  private button: HTMLButtonElement | null = null;

  constructor() {
    this.element.className = "status-view";
    this.element.setAttribute("role", "status");
    this.element.hidden = true;
  }

  /** Whether the block shows a control that should take focus. */
  get actionable(): boolean {
    return this.button !== null;
  }

  set(status: Status | null) {
    this.button = null;
    if (!status) {
      this.element.hidden = true;
      this.element.replaceChildren();
      return;
    }
    const text = document.createElement("p");
    text.className = "status-message";
    if (status.kind === "loading") {
      text.textContent = status.message ?? "Chargement…";
      this.button = action("Annuler", status.cancel);
    } else if (status.kind === "error") {
      text.textContent = status.message;
      this.button = status.retry
        ? action("Réessayer", status.retry)
        : action("Retour", status.leave);
    } else {
      text.textContent = status.message;
    }
    this.element.dataset.kind = status.kind;
    this.element.replaceChildren(
      ...(this.button ? [text, this.button] : [text]),
    );
    this.element.hidden = false;
  }

  focus(): boolean {
    this.button?.focus();
    return this.button !== null;
  }
}

/** Whether a failed request is worth retrying for the same target. */
export function isRecoverable(error: unknown): boolean {
  return (
    error instanceof XtreamError &&
    (error.kind === "timeout" ||
      error.kind === "unavailable" ||
      error.kind === "invalid")
  );
}

/** French message for a failure, never the provider's raw error. */
export function failureMessage(error: unknown): string {
  return error instanceof XtreamError
    ? error.message
    : "Une erreur inattendue est survenue.";
}
