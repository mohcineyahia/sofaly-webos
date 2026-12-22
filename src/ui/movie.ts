import {
  formatSubtitleProbe,
  getVodInfo,
  type Movie,
  type MovieDetails,
} from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { App } from "./app";
import { detailRequest, detailView } from "./detail";
import { playback } from "./playback";
import { action, type Screen } from "./stack";
import { isRecoverable } from "./status";

export function movieDetail(app: App, movie: Movie): Screen {
  const title = movie.name ?? "Film sans titre";
  const view = detailView("Film", title);
  view.artwork(movie.poster);
  const metadata = document.createElement("p");
  const synopsis = document.createElement("p");
  metadata.hidden = synopsis.hidden = true;
  view.summary.append(metadata, synopsis);
  let playable:
    | (Pick<MovieDetails, "extension" | "textSources"> & {
        subtitleProbe?: string;
      })
    | undefined;
  const play = action("Lire", () => {
    if (playable?.extension) {
      app.stack.push(
        playback(app, {
          title: view.heading.textContent ?? title,
          type: "movie",
          id: movie.id,
          extension: playable.extension,
          textSources: playable.textSources,
          subtitleProbe: playable.subtitleProbe,
        }),
      );
    }
  });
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
      duration === null
        ? null
        : duration < 60
          ? `${duration} s`
          : `${Math.floor(duration / 60)} min`,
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
        subtitleProbe: formatSubtitleProbe(details.subtitleProbe),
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
    dispose: () => request.dispose(),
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
