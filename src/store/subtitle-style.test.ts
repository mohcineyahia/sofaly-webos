import { expect, test } from "vitest";
import { scopeKey } from "./account";
import { readSubtitleStyle, saveSubtitleStyle } from "./subtitle-style";

function memory() {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

test("a saved look is read back, and an unusable record falls back to the defaults", () => {
  const storage = memory();
  const defaults = { size: "medium", background: true };
  expect(readSubtitleStyle(storage, "a")).toEqual(defaults);
  expect(
    saveSubtitleStyle(storage, "a", { size: "large", background: false }),
  ).toBe(true);
  expect(readSubtitleStyle(storage, "a")).toEqual({
    size: "large",
    background: false,
  });
  expect(readSubtitleStyle(storage, "b")).toEqual(defaults);
  for (const record of [
    "{",
    "null",
    '{"size":"huge","background":true}',
    '{"size":"toString","background":true}',
    '{"size":"large"}',
  ]) {
    storage.setItem(scopeKey("a", "subtitle-style"), record);
    expect(readSubtitleStyle(storage, "a")).toEqual(defaults);
  }
});
