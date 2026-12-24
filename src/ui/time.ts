/** A running time as read on TV listings: "45 min", "2 h", "2 h 05"; seconds below a minute. */
export function runtime(seconds: number) {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  const hours = `${Math.floor(minutes / 60)} h`;
  return rest ? `${hours} ${String(rest).padStart(2, "0")}` : hours;
}
