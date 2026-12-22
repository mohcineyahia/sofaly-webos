export function normalizeTitle(value: string) {
  return value.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function matchesTitlePrefix(
  normalizedTitle: string,
  normalizedQuery: string,
) {
  return (
    normalizedQuery.length > 0 && normalizedTitle.startsWith(normalizedQuery)
  );
}

const WORD = /[\p{L}\p{N}]/u;

/** Diagnostic only: whether the query starts any word of the title, not just the first. */
export function matchesWordStart(
  normalizedTitle: string,
  normalizedQuery: string,
) {
  if (!normalizedQuery) return false;
  let offset = 0;
  let previous = "";
  for (const char of normalizedTitle) {
    if (
      !WORD.test(previous) &&
      normalizedTitle.startsWith(normalizedQuery, offset)
    )
      return true;
    previous = char;
    offset += char.length;
  }
  return false;
}

/**
 * Diagnostic only: the first characters of a name with letters and digits masked, so a
 * provider tag such as "FR - " shows as "AA - " without revealing the title.
 */
export function maskedStart(name: string, length = 6) {
  return [...name.trim()]
    .slice(0, length)
    .map((char) =>
      /\p{Lu}/u.test(char)
        ? "A"
        : /\p{L}/u.test(char)
          ? "a"
          : /\p{N}/u.test(char)
            ? "9"
            : /\s/u.test(char)
              ? " "
              : /[-|:[\]()._/#*+~]/.test(char)
                ? char
                : "?",
    )
    .join("");
}

/** The most frequent masked starts, most common first. */
export function commonStarts(names: readonly string[], limit = 3) {
  const counts = new Map<string, number>();
  for (const name of names) {
    const shape = maskedStart(name);
    if (shape) counts.set(shape, (counts.get(shape) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([shape, count]) => ({ shape, count }));
}
