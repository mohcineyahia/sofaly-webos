import { scopeKey, type StorageLike } from "./account";

export const SUBTITLE_SIZES = {
  small: "Petite",
  medium: "Moyenne",
  large: "Grande",
} as const;

export type SubtitleSize = keyof typeof SUBTITLE_SIZES;
export interface SubtitleStyle {
  size: SubtitleSize;
  background: boolean;
}

const DEFAULTS: SubtitleStyle = { size: "medium", background: true };

/** The saved look, or the defaults when nothing usable is stored. */
export function readSubtitleStyle(
  storage: StorageLike,
  scope: string,
): SubtitleStyle {
  try {
    const saved: unknown = JSON.parse(
      storage.getItem(scopeKey(scope, "subtitle-style")) ?? "null",
    );
    if (
      saved &&
      typeof saved === "object" &&
      "size" in saved &&
      "background" in saved
    ) {
      const { size, background } = saved;
      if (
        typeof size === "string" &&
        Object.hasOwn(SUBTITLE_SIZES, size) &&
        typeof background === "boolean"
      )
        return { size: size as SubtitleSize, background };
    }
  } catch {
    // Unreadable: the defaults apply until the viewer's next choice replaces the record.
  }
  return { ...DEFAULTS };
}

export function saveSubtitleStyle(
  storage: StorageLike,
  scope: string,
  value: SubtitleStyle,
) {
  try {
    storage.setItem(scopeKey(scope, "subtitle-style"), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
