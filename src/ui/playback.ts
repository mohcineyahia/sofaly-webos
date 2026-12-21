import type { App } from "./app";
import { action, type Screen } from "./stack";

/**
 * Clearly marked stand-in for the player until M4 (U4): it names what would play and
 * plays nothing. Return or Back goes back to the invoking control.
 */
export function simulatedPlayback(app: App, title: string): Screen {
  const element = document.createElement("section");
  element.className = "screen playback-simulated";
  const label = document.createElement("p");
  label.className = "caption";
  label.textContent = "Lecture simulée";
  const heading = document.createElement("h1");
  heading.textContent = title;
  const note = document.createElement("p");
  note.textContent =
    "Aucune vidéo n’est lue : le lecteur arrive à l’étape suivante.";
  const back = action("Retour", () => app.stack.dismiss(screen));
  element.append(label, heading, note, back);
  const screen: Screen = {
    element,
    show: () => back.focus(),
    handleKey: () => false,
  };
  return screen;
}
