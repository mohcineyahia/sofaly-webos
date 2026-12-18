# Sofaly

Sofaly is a personal webOS application planned for an LG C5 running webOS 25. It will browse movies and series from an Xtream Codes server and aims to provide reliable audio-track selection and synchronized subtitles.

## Version 1

Connect to an Xtream account; browse movies, series, seasons and episodes; control playback with the remote; select audio and subtitles; adjust subtitle timing; save language preferences and resume playback. Live TV, multiple profiles, store publication and a transcoding server are outside v1.

## Planned stack

TypeScript, Vite and native DOM without a UI framework; Vitest, ESLint and Prettier; a small fake Xtream server for development and tests; and the webOS CLI for packaging and installation.

## Status

M0 (setup): this repository currently contains project context, not a working application. TV playback capabilities and browser compatibility remain to be verified in M1.

See [the specification](docs/SPEC.md) for scope, architecture, milestones and risks.

## Security

Never commit real credentials, server URLs, TV IP addresses or passphrases. Stream URLs contain credentials: never log them and mask them in debug output. Tests and CI must use only the fake server.

## License

MIT; see [LICENSE](LICENSE).
