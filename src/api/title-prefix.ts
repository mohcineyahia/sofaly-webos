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
