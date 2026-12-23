import { stripProviderTags } from "../api/title-prefix";

/** A provider name split into its leading tags ("FR", "4K") and the title proper. */
export function splitName(name: string): { tags: string; title: string } {
  const title = stripProviderTags(name);
  const whole = name.trim();
  if (title === whole || !whole.endsWith(title))
    return { tags: "", title: whole || name };
  const tags = whole
    .slice(0, whole.length - title.length)
    .replace(/[|[\]:–-]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return { tags, title };
}

/**
 * A name with its provider tags set as a quiet badge before the title, so "|FR| Drame"
 * reads cleanly without losing which version it is.
 */
export function nameContent(name: string): Node[] {
  const { tags, title } = splitName(name);
  if (!tags) return [document.createTextNode(title)];
  const badge = document.createElement("span");
  badge.className = "name-tag";
  badge.textContent = tags;
  return [badge, document.createTextNode(` ${title}`)];
}
