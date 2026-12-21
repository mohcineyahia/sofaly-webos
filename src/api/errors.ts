export type XtreamErrorKind =
  "refused" | "unavailable" | "timeout" | "canceled" | "invalid";

const MESSAGES: Record<XtreamErrorKind, string> = {
  refused: "Le serveur a refusé l'accès avec ces identifiants.",
  unavailable: "Le serveur est injoignable pour le moment.",
  timeout: "Le serveur n'a pas répondu dans les 10 secondes.",
  canceled: "La demande a été annulée.",
  invalid: "La réponse du serveur est inutilisable.",
};

/**
 * A failed Xtream request. The message is a French UI string and never contains the
 * server address, the credentials or the provider's raw error.
 */
export class XtreamError extends Error {
  readonly kind: XtreamErrorKind;

  constructor(kind: XtreamErrorKind) {
    super(MESSAGES[kind]);
    this.name = "XtreamError";
    this.kind = kind;
  }
}

/** Replaces every occurrence of the given secrets, raw or URL-encoded, before text is shown or logged. */
export function maskSecrets(
  text: string,
  secrets: readonly (string | undefined)[],
): string {
  const variants = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    variants.add(secret);
    variants.add(encodeURIComponent(secret));
    variants.add(new URLSearchParams({ s: secret }).toString().slice(2));
  }
  let masked = text;
  for (const variant of [...variants].sort((a, b) => b.length - a.length)) {
    masked = masked.split(variant).join("***");
  }
  return masked;
}
