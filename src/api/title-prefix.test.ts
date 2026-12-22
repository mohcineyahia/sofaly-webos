import { expect, test } from "vitest";
import { maskedStart, matchesWordStart } from "./title-prefix";

test("word starts are found after separators, never inside a word", () => {
  expect(matchesWordStart("fr - etoile", "etoi")).toBe(true);
  expect(matchesWordStart("|fr| etoile", "etoi")).toBe(true);
  expect(matchesWordStart("etoile", "etoi")).toBe(true);
  expect(matchesWordStart("betoile", "etoi")).toBe(false);
  expect(matchesWordStart("\u{20BB7}star", "star")).toBe(false);
  expect(matchesWordStart("\u{20BB7} star", "star")).toBe(true);
});

test("masked starts keep separators and hide letters and digits", () => {
  expect(maskedStart("FR - Étoile")).toBe("AA - A");
  expect(maskedStart("[4K] x")).toBe("[9A] a");
  expect(maskedStart("\u{20BB7}é")).toBe("aa");
});
