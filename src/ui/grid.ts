export type Direction = "up" | "down" | "left" | "right";

export interface GridFocus {
  index: number;
  /** Column the viewer is following; kept across a short row until a horizontal move. */
  column: number;
}

export function gridStart(index = 0, columns = 6): GridFocus {
  return { index, column: index % columns };
}

/**
 * Moves focus in a row-major grid without wrapping. Returns null at an edge, so the
 * screen decides what lies beyond it (for example the category strip above row one).
 */
export function moveInGrid(
  focus: GridFocus,
  count: number,
  columns: number,
  direction: Direction,
): GridFocus | null {
  const { index, column } = focus;
  const row = Math.floor(index / columns);
  switch (direction) {
    case "left":
      return index % columns === 0
        ? null
        : { index: index - 1, column: (index - 1) % columns };
    case "right":
      return index % columns === columns - 1 || index + 1 >= count
        ? null
        : { index: index + 1, column: (index + 1) % columns };
    case "down": {
      const start = (row + 1) * columns;
      if (start >= count) return null;
      return { index: Math.min(start + column, count - 1), column };
    }
    case "up":
      return row === 0 ? null : { index: (row - 1) * columns + column, column };
  }
}

/** First visible row after a move, scrolling the fewest rows needed to show `row`. */
export function firstVisibleRow(
  row: number,
  currentFirst: number,
  visibleRows: number,
): number {
  if (row < currentFirst) return row;
  if (row >= currentFirst + visibleRows) return row - visibleRows + 1;
  return currentFirst;
}
