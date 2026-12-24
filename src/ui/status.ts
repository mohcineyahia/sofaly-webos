import { XtreamError, type XtreamErrorKind } from "../api/errors";
import { messages } from "./i18n";
import { action } from "./stack";

const text = messages(
  {
    loading: "Chargement…",
    cancel: "Annuler",
    retry: "Réessayer",
    back: "Retour",
    unexpected: "Une erreur inattendue est survenue.",
    errors: {
      refused: "Le serveur a refusé l'accès avec ces identifiants.",
      unavailable: "Le serveur est injoignable pour le moment.",
      timeout: "Le serveur n'a pas répondu dans les 10 secondes.",
      canceled: "La demande a été annulée.",
      invalid: "La réponse du serveur est inutilisable.",
      conflict: "Le serveur a renvoyé un autre titre que celui demandé.",
    } as Record<XtreamErrorKind, string>,
  },
  {
    loading: "Loading…",
    cancel: "Cancel",
    retry: "Retry",
    back: "Back",
    unexpected: "Something unexpected went wrong.",
    errors: {
      refused: "The server refused access with these credentials.",
      unavailable: "The server cannot be reached right now.",
      timeout: "The server did not answer within 10 seconds.",
      canceled: "The request was canceled.",
      invalid: "The server's answer cannot be used.",
      conflict: "The server returned a different title from the one requested.",
    },
  },
);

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
    const line = document.createElement("p");
    line.className = "status-message";
    if (status.kind === "loading") {
      line.textContent = status.message ?? text().loading;
      this.button = action(text().cancel, status.cancel);
    } else if (status.kind === "error") {
      line.textContent = status.message;
      this.button = status.retry
        ? action(text().retry, status.retry)
        : action(text().back, status.leave);
    } else {
      line.textContent = status.message;
    }
    this.element.dataset.kind = status.kind;
    this.element.replaceChildren(
      ...(this.button ? [line, this.button] : [line]),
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

/** The message for a failure in the interface language, never the provider's raw error. */
export function failureMessage(error: unknown): string {
  return error instanceof XtreamError
    ? text().errors[error.kind]
    : text().unexpected;
}
