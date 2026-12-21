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

function encoded(secret: string): string | null {
  try {
    return encodeURIComponent(secret);
  } catch {
    return null; // An unpaired surrogate; the form-encoded variant still covers it.
  }
}

/** Matches a variant literally, except that percent-escape hex digits may use either case. */
function pattern(variant: string): RegExp {
  const source = variant
    .split(/(%[0-9A-Fa-f]{2})/)
    .map((part, index) =>
      index % 2
        ? `%${[...part.slice(1)].map((digit) => `[${digit.toLowerCase()}${digit.toUpperCase()}]`).join("")}`
        : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  return new RegExp(source, "g");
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
    const uri = encoded(secret);
    if (uri) variants.add(uri);
    variants.add(new URLSearchParams({ s: secret }).toString().slice(2));
  }
  let masked = text;
  for (const variant of [...variants].sort((a, b) => b.length - a.length)) {
    masked = masked.replace(pattern(variant), "***");
  }
  return masked;
}
