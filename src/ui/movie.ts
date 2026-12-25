import { getVodInfo, type Movie, type MovieDetails } from "../api/catalog";
import { XtreamError } from "../api/errors";
import {
  pointProgress,
  readWatchEntry,
  resumePoint,
} from "../store/watch-history";
import type { App } from "./app";
import { detailRequest, detailView } from "./detail";
import { favoriteControls } from "./favorites";
import { setProgress } from "./progress";
import { playTitle } from "./resume";
import { action, type Screen } from "./stack";
import { isRecoverable } from "./status";
import { runtime } from "./time";
import { messages } from "./i18n";

const text = messages(
  {
    untitled: "Film sans titre",
    kind: "Film",
    play: "Lire",
    unconfirmed: "Impossible de confirmer l’identité du film ou son format.",
    unavailable: "Les informations du film sont indisponibles.",
  },
  {
    untitled: "Untitled film",
    kind: "Film",
    play: "Play",
    unconfirmed: "The film’s identity or format cannot be confirmed.",
    unavailable: "The film’s information is unavailable.",
  },
);

export function moviePlayable(movie: Movie, details: MovieDetails) {
  if (
    details.id !== movie.id ||
    (movie.name && details.name && movie.name !== details.name) ||
    (movie.extension &&
      details.extension &&
      movie.extension !== details.extension)
  )
    throw new XtreamError("conflict");
  const extension =
    movie.extension ?? (details.identityConfirmed ? details.extension : null);
  if (!extension) return null;
  return {
    extension,
    textSources: details.identityConfirmed
      ? details.textSources
      : { status: "unknown" as const },
  };
}

export function movieDetail(app: App, movie: Movie): Screen {
  const title = movie.name ?? text().untitled;
  const view = detailView(text().kind, title);
  view.artwork(movie.poster);
  const metadata = document.createElement("p");
  const synopsis = document.createElement("p");
  metadata.hidden = synopsis.hidden = true;
  view.summary.append(metadata, synopsis);
  let playable: Pick<MovieDetails, "extension" | "textSources"> | undefined;
  const play = action(text().play, () => {
    if (playable?.extension) {
      playTitle(app, {
        title: view.heading.textContent ?? title,
        type: "movie",
        id: movie.id,
        extension: playable.extension,
        textSources: playable.textSources,
        watch: { kind: "movie", id: movie.id },
      });
    }
  });
  play.classList.add("detail-play");
  play.hidden = true;
  /** A saved position shows on the Play button, as on Continue watching. */
  function showProgress() {
    const scope = app.account?.scope;
    setProgress(
      play,
      scope
        ? pointProgress(
            resumePoint(
              readWatchEntry(app.storage, scope, {
                kind: "movie",
                id: movie.id,
              }),
            ),
          )
        : undefined,
    );
  }
  showProgress();
  function focusPrimary() {
    if (!play.hidden) play.focus();
    else view.status.focus();
  }
  const favorite = favoriteControls(
    app,
    { kind: "movies", id: movie.id },
    view.summary,
    focusPrimary,
  );
  view.controls.prepend(favorite.element);
  view.controls.append(play);
  const leave = () => app.stack.dismiss(screen);

  function render(details: MovieDetails) {
    const file = moviePlayable(movie, details);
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
    if (file) {
      playable = file;
      play.hidden = false;
    } else {
      view.status.set({
        kind: "error",
        message: text().unconfirmed,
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
      } else {
        favorite.show();
        showProgress();
        focusPrimary();
      }
    },
    handleKey: favorite.handleKey,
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
        message: text().unavailable,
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
