export function normalizeTitle(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim();
}

const PROVIDER_TAG =
  /^\s*(?:\|[^|]{1,12}\||\[[^\]]{1,12}\]|[A-Z0-9]{2,4}\s*[-–:]\s+)/u;

/** The name without leading provider tags such as "|FR| ", "[4K] ", "FR - " or "EN: ". */
export function stripProviderTags(name: string) {
  let rest = name;
  for (let i = 0; i < 4; i++) {
    const tag = PROVIDER_TAG.exec(rest);
    if (!tag) break;
    rest = rest.slice(tag[0].length);
  }
  return rest.trim() || name;
}

export type TitleKey = { key: string; full: string };

export function titleKey(name: string): TitleKey {
  return {
    key: normalizeTitle(stripProviderTags(name)),
    full: normalizeTitle(name),
  };
}

/**
 * Where a normalized query appears in a title: 0 at its start, 1 at a word start, 2 inside
 * a word, undefined when absent. Provider tags are ignored unless the query includes them.
 */
export function titleMatchRank({ key, full }: TitleKey, query: string) {
  if (!query) return undefined;
  if (key.startsWith(query)) return 0;
  const tagLength = full.length - key.length;
  if (
    tagLength > 0 &&
    query.length > tagLength &&
    full.endsWith(key) &&
    full.startsWith(query)
  )
    return 0;
  if (matchesWordStart(key, query)) return 1;
  if (key.includes(query)) return 2;
  return undefined;
}

/** Matching items for a raw query, title starts first, then word starts, then the rest. */
export function rankTitles<T>(
  items: readonly T[],
  keyOf: (item: T) => TitleKey,
  rawQuery: string,
) {
  const query = normalizeTitle(rawQuery);
  const ranked: { item: T; rank: number }[] = [];
  for (const item of items) {
    const rank = titleMatchRank(keyOf(item), query);
    if (rank !== undefined) ranked.push({ item, rank });
  }
  return ranked.sort((a, b) => a.rank - b.rank).map(({ item }) => item);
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

/** Whether the query starts any word of the title, not just the first. */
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
