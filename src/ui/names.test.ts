import { expect, test } from "vitest";
import { splitName } from "./names";

test("leading provider tags become a badge and the title stays whole", () => {
  expect(splitName("|FR| Drame")).toEqual({ tags: "FR", title: "Drame" });
  expect(splitName("[4K] |EN| Night Train")).toEqual({
    tags: "4K EN",
    title: "Night Train",
  });
  expect(splitName("FR - Le Voyage")).toEqual({
    tags: "FR",
    title: "Le Voyage",
  });
  expect(splitName("2001: L'odyssée")).toEqual({
    tags: "",
    title: "2001: L'odyssée",
  });
  expect(splitName("  Sans tag ")).toEqual({ tags: "", title: "Sans tag" });
});
