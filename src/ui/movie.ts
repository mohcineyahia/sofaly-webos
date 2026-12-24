import { getVodInfo, type Movie, type MovieDetails } from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { App } from "./app";
import { detailRequest, detailView } from "./detail";
import { playback } from "./playback";
import { action, type Screen } from "./stack";
import { isRecoverable } from "./status";

/** A running time as read on TV listings: "45 min", "2 h", "2 h 05"; seconds below a minute. */
export function runtime(seconds: number) {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  const hours = `${Math.floor(minutes / 60)} h`;
  return rest ? `${hours} ${String(rest).padStart(2, "0")}` : hours;
}

export function movieDetail(app: App, movie: Movie): Screen {
  const title = movie.name ?? "Film sans titre";
  const view = detailView("Film", title);
  view.artwork(movie.poster);
  const metadata = document.createElement("p");
  const synopsis = document.createElement("p");
  metadata.hidden = synopsis.hidden = true;
  view.summary.append(metadata, synopsis);
  let playable: Pick<MovieDetails, "extension" | "textSources"> | undefined;
  const play = action("Lire", () => {
    if (playable?.extension) {
      app.stack.push(
        playback(app, {
          title: view.heading.textContent ?? title,
          type: "movie",
          id: movie.id,
          extension: playable.extension,
          textSources: playable.textSources,
        }),
      );
    }
  });
  play.classList.add("detail-play");
  play.hidden = true;
  view.controls.append(play);
  const leave = () => app.stack.dismiss(screen);

  function render(details: MovieDetails) {
    if (
      details.id !== movie.id ||
      (movie.name && details.name && movie.name !== details.name) ||
      (movie.extension &&
        details.extension &&
        movie.extension !== details.extension)
    ) {
      throw new XtreamError("conflict");
    }
    view.heading.textContent = details.name ?? title;
    synopsis.textContent = details.plot;
    synopsis.hidden = !details.plot;
    const duration = details.durationSeconds;
    const fields = [
      details.year,
      duration === null ? null : runtime(duration),
    ].filter(Boolean);
    metadata.textContent = fields.join(" · ");
    metadata.hidden = fields.length === 0;
    const poster = details.poster ?? movie.poster;
    view.artwork(poster, details.backdrop ?? poster);
    if (movie.extension || (details.identityConfirmed && details.extension)) {
      playable = {
        extension: movie.extension ?? details.extension,
        textSources: details.identityConfirmed
          ? details.textSources
          : { status: "unknown" },
      };
      play.hidden = false;
    } else {
      view.status.set({
        kind: "error",
        message: "Impossible de confirmer l’identité du film ou son format.",
        leave,
      });
    }
  }

  let started = false;
  const screen: Screen = {
    element: view.element,
    show() {
      if (!started) {
        started = true;
        void request.start();
      } else if (!play.hidden) {
        play.focus();
      } else {
        view.status.focus();
      }
    },
    handleKey(key) {
      if (key !== "up" && key !== "down") return false;
      const before = view.summary.scrollTop;
      view.summary.scrollTop += key === "down" ? 160 : -160;
      return view.summary.scrollTop !== before;
    },
    dispose() {
      request.dispose();
      view.dispose();
    },
  };
  const request = detailRequest(
    app,
    screen,
    view.status,
    (account, signal) => getVodInfo(account, movie.id, { signal }),
    render,
    (error) => {
      if (!movie.extension || !isRecoverable(error)) return false;
      view.status.set({
        kind: "notice",
        message: "Les informations du film sont indisponibles.",
      });
      playable = {
        extension: movie.extension,
        textSources: { status: "unknown" },
      };
      play.hidden = false;
      return true;
    },
  );
  return screen;
}
