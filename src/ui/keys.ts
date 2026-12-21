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
