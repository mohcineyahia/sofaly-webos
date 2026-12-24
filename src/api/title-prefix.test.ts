import { expect, test } from "vitest";
import {
  maskedStart,
  matchesWordStart,
  rankTitles,
  stripProviderTags,
  titleKey,
  titleMatchRank,
} from "./title-prefix";

test("leading provider tags are ignored, real titles are kept", () => {
  expect(stripProviderTags("|FR| Le Bateau")).toBe("Le Bateau");
  expect(stripProviderTags("|EN| [4K] The Boat")).toBe("The Boat");
  expect(stripProviderTags("FR - Étoile")).toBe("Étoile");
  expect(stripProviderTags("EN: Star")).toBe("Star");
  expect(stripProviderTags("WALL-E")).toBe("WALL-E");
  expect(stripProviderTags("Alien: Covenant")).toBe("Alien: Covenant");
  expect(stripProviderTags("[REC]")).toBe("[REC]");
  expect(stripProviderTags("[REC] 2")).toBe("[REC] 2");
  expect(stripProviderTags("|FR| 2001: A Space Odyssey")).toBe(
    "2001: A Space Odyssey",
  );
  expect(stripProviderTags("[Multi] VOSTFR - Titre")).toBe("Titre");
  expect(
    stripProviderTags("|FR| [MULTI] VOSTFR - 4K - HDR - 1080P - Titre"),
  ).toBe("Titre");
  expect(
    titleMatchRank(titleKey("|FR| [MULTI] VOSTFR - 4K - HDR - Titre"), "hd"),
  ).toBeUndefined();
  expect(stripProviderTags("fr - Étoile")).toBe("Étoile");
  expect(stripProviderTags("It: Chapter Two")).toBe("It: Chapter Two");
  expect(titleMatchRank(titleKey("fr - Étoile"), "etoile")).toBe(0);
  expect(titleMatchRank(titleKey("fr - Étoile"), "fr")).toBeUndefined();
  expect(titleKey("|FR|  Le   Bâteau ").key).toBe("le bateau");
});

test("search finds any part of a title, tag-insensitive, best matches first", () => {
  const names = [
    "|FR| Abateau",
    "|EN| The Boat",
    "Bateau ivre",
    "|FR| Le Bateau",
    "FR - Le Bâteau rouge",
    "[REC]",
  ];
  const search = (query: string) => rankTitles(names, titleKey, query);
  expect(search("bateau")).toEqual([
    "Bateau ivre",
    "|FR| Le Bateau",
    "FR - Le Bâteau rouge",
    "|FR| Abateau",
  ]);
  expect(search("LE BAT")).toEqual(["|FR| Le Bateau", "FR - Le Bâteau rouge"]);
  expect(search("|fr| le")).toEqual(["|FR| Le Bateau"]);
  expect(search("fr")).toEqual([]);
  expect(search("rec")).toEqual(["[REC]"]);
  expect(search("  ")).toEqual([]);
  const classics = ["|FR| 2001: A Space Odyssey", "[REC] 2", "|EN| Recall"];
  expect(rankTitles(classics, titleKey, "2001")).toEqual([classics[0]]);
  expect(rankTitles(classics, titleKey, "rec")).toEqual([
    "|EN| Recall",
    "[REC] 2",
  ]);
});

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
