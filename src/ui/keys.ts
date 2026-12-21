export type Key =
  | "up"
  | "down"
  | "left"
  | "right"
  | "ok"
  | "back"
  | "red"
  | "green"
  | "yellow"
  | "blue";

// webOS remote keys: Back is keyCode 461; desktop browsers use Escape or Backspace.
export function isBack(event: KeyboardEvent): boolean {
  return (
    event.keyCode === 461 ||
    event.key === "Escape" ||
    event.key === "Backspace" ||
    event.key === "GoBack" ||
    event.key === "BrowserBack"
  );
}

export function isOk(event: KeyboardEvent): boolean {
  return event.key === "Enter" || event.keyCode === 13;
}

const NAMED: Record<string, Key> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  ColorF0Red: "red",
  ColorF1Green: "green",
  ColorF2Yellow: "yellow",
  ColorF3Blue: "blue",
};

// The LG remote reports keyCodes; arrows and color keys may arrive without a usable `key`.
const CODES: Record<number, Key> = {
  37: "left",
  38: "up",
  39: "right",
  40: "down",
  403: "red",
  404: "green",
  405: "yellow",
  406: "blue",
};

/** Maps a key event to a remote key, or null for keys the interface does not use. */
export function toKey(event: KeyboardEvent): Key | null {
  if (isBack(event)) return "back";
  if (isOk(event)) return "ok";
  return NAMED[event.key] ?? CODES[event.keyCode] ?? null;
}
