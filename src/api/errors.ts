export type XtreamErrorKind =
  "refused" | "unavailable" | "timeout" | "canceled" | "invalid" | "conflict";

const MESSAGES: Record<XtreamErrorKind, string> = {
  refused: "Le serveur a refusé l'accès avec ces identifiants.",
  unavailable: "Le serveur est injoignable pour le moment.",
  timeout: "Le serveur n'a pas répondu dans les 10 secondes.",
  canceled: "La demande a été annulée.",
  invalid: "La réponse du serveur est inutilisable.",
  conflict: "Le serveur a renvoyé un autre titre que celui demandé.",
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

function anyCase(hex: string): string {
  return [...hex]
    .map((digit) => `[${digit.toLowerCase()}${digit.toUpperCase()}]`)
    .join("");
}

/**
 * Matches a variant literally, except that the hex digits of percent escapes and JSON
 * \uXXXX escapes may use either case.
 */
function pattern(variant: string): RegExp {
  const source = variant
    .split(/(%[0-9A-Fa-f]{2}|\\u[0-9A-Fa-f]{4})/)
    .map((part, index) =>
      index % 2 === 0
        ? part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        : part.startsWith("%")
          ? `%${anyCase(part.slice(1))}`
          : `\\\\u${anyCase(part.slice(2))}`,
    )
    .join("");
  return new RegExp(source, "g");
}

/**
 * Replaces every occurrence of the given secrets before text is shown or logged: raw,
 * URL-encoded (loose and strict), form-encoded and JSON-escaped (including \uXXXX escapes
 * of non-ASCII characters). Matches are found in the
 * original text and their union is masked, so overlapping secrets cannot uncover each other.
 */
export function maskSecrets(
  text: string,
  secrets: readonly (string | undefined)[],
): string {
  const variants = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    variants.add(secret);
    const uri = encoded(secret);
    if (uri) {
      variants.add(uri);
      variants.add(
        uri.replace(
          /[!'()*]/g,
          (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
        ),
      );
    }
    variants.add(new URLSearchParams({ s: secret }).toString().slice(2));
    const url = new URL("http://mask.invalid/");
    url.search = `s=${secret}`;
    variants.add(url.search.slice(3));
    const json = JSON.stringify(secret).slice(1, -1);
    // PHP's json_encode writes non-ASCII code units as \uXXXX by default.
    const ascii = json.replace(
      /[\u0080-\uffff]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
    for (const spelling of [json, ascii]) {
      variants.add(spelling);
      variants.add(spelling.replaceAll("/", "\\/"));
    }
  }
  const hidden = new Uint8Array(text.length);
  for (const variant of variants) {
    const regex = pattern(variant);
    // Restart one character after each match so overlapping occurrences are all found.
    for (let match = regex.exec(text); match; match = regex.exec(text)) {
      hidden.fill(1, match.index, match.index + match[0].length);
      regex.lastIndex = match.index + 1;
    }
  }
  let masked = "";
  for (let i = 0; i < text.length; i++) {
    if (!hidden[i]) masked += text[i];
    else if (!hidden[i - 1] || i === 0) masked += "***";
  }
  return masked;
}
