# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

## Project

The VS Code extension of [golyze](https://github.com/golyze/golyze), a Go linter. Its ID is `golyze.golyze`. Its issues are in `golyze/golyze`. The ID and the oldest VS Code that `package.json` allows are visible to users, so do not change them as a side effect.

## Commands

`mise.toml` names the Node.js and Go releases that CI uses. Install the packages with `npm ci`.

- `npm run lint`: ESLint.
- `npm run typecheck`: TypeScript, for the extension and the tests.
- `npm run build`: bundles the extension into `dist`.
- `npm test`: builds, then runs the tests in VS Code with the extension loaded from this directory.
- `npm run package`, then `npm run test:vsix`: builds `golyze.vsix`, installs it into an empty profile and runs the tests against it.

The tests download VS Code into `.vscode-test` and open its windows. `VSCODE_VERSION=minimum` runs them in the oldest VS Code that `package.json` allows, the default is the current one. On Linux without a display, run them with `xvfb-run -a`. They run the latest release of golyze, or the binary that `GOLYZE_BINARY` names. `npm test -- server` runs only the window `server` of `test/runTests.ts`.

## Tests

- `test/harness` downloads VS Code and starts it with a new profile and a copy of a directory of `test/fixtures`. A new kind of run calls `runSuite` from there.
- `test/suite` holds the tests, which run inside VS Code with Mocha. `runSuite` takes the directories of `test/suite` to run.
- The golyze on the `PATH` of a window is a script that notes each start and then becomes golyze. `test/suite/golyze.ts` reads these notes, so that a test can say which binary was started, and that none was.
- `test/suite/messages.ts` notes the messages of the extension. It works only when the extension is loaded from this directory, so leave it out of the suites that `test/runVsix.ts` runs.

## GitHub Actions

`uses:` lines stay on version tags, and `.github/workflows/actions.lock` pins them to commits. After adding or changing a `uses:` line, run `gh actions-lock` and commit the updated lockfile. Use only actions that the workflows of `golyze/golyze` use too.

## Commits and PRs

Use Conventional Commits, also for the title of a PR, which becomes the commit on `main`. All committed artifacts are written in English.
