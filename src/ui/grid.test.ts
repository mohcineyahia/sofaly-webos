import { expect, test } from "vitest";
import { gridStart, moveInGrid, firstVisibleRow, type Direction } from "./grid";

function walk(count: number, columns: number, moves: Direction[]) {
  let focus = gridStart(0, columns);
  const visited: number[] = [];
  for (const move of moves) {
    focus = moveInGrid(focus, count, columns, move) ?? focus;
    visited.push(focus.index + 1);
  }
  return visited;
}

test("a 19-title grid keeps the followed column across the short last row (U1)", () => {
  expect(walk(19, 6, ["down", "down", "right", "right", "down", "up"])).toEqual(
    [7, 13, 14, 15, 19, 15],
  );
});

test("the five-column alternative reaches 13 with the same keys", () => {
  expect(walk(19, 5, ["down", "down", "right", "right"]).at(-1)).toBe(13);
});

test("edges never wrap", () => {
  const first = gridStart(0, 6);
  expect(moveInGrid(first, 19, 6, "up")).toBeNull();
  expect(moveInGrid(first, 19, 6, "left")).toBeNull();
  expect(moveInGrid({ index: 5, column: 5 }, 19, 6, "right")).toBeNull();
  expect(moveInGrid({ index: 18, column: 2 }, 19, 6, "down")).toBeNull();
  expect(moveInGrid({ index: 18, column: 2 }, 19, 6, "right")).toBeNull();
});

test("a horizontal move replaces the followed column", () => {
  const short = { index: 18, column: 2 };
  const left = moveInGrid({ index: 13, column: 1 }, 19, 6, "left");
  expect(left).toEqual({ index: 12, column: 0 });
  expect(moveInGrid(short, 19, 6, "up")).toEqual({ index: 14, column: 2 });
});

test("the viewport scrolls the fewest rows to keep focus visible", () => {
  expect(firstVisibleRow(0, 0, 2)).toBe(0);
  expect(firstVisibleRow(1, 0, 2)).toBe(0);
  expect(firstVisibleRow(2, 0, 2)).toBe(1);
  expect(firstVisibleRow(1, 1, 2)).toBe(1);
  expect(firstVisibleRow(0, 1, 2)).toBe(0);
});
