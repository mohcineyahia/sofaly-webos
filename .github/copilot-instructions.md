# Copilot instructions

- Write all repository content in English, including code, comments, documentation, issues, pull requests and commits. Communicate with the owner in French.
- Follow `README.md` and `docs/SPEC.md`. Treat unverified TV capabilities as open questions, not established behavior.
- Use TypeScript, Vite and native DOM without a UI framework; use Vitest, ESLint and Prettier. Avoid heavy dependencies and unnecessary process or abstractions.
- Design remote-control-first UI: visible focus, predictable spatial navigation and support for directional, OK, Back and color buttons.
- Keep pull requests small, with one intent each. Propose a plan for the owner's approval before implementation; do not merge without the owner's approval.
- When a milestone closes, update the DATA object in docs/architecture.html in the closing PR or right after.
- Tests and CI must use only the fake Xtream server and synthetic data, never a real account or server.
- Never commit real credentials, server URLs, TV IP addresses or passphrases. Do not put credentials in issues, pull requests, logs or the project Library.
- Stream URLs contain credentials: never log them, and mask sensitive URLs and credentials in debug output, including error paths. Use placeholders in examples.
- Apply the brief's trainer mode: explain upcoming work and the relevant practice concisely in French, present user decisions with trade-offs, and summarize the takeaway when the task ends.
- Do not add custom agents or skills before M4, or introduce a heavy framework or complex release process.
