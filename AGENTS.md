# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

## Project

The VS Code extension of [golyze](https://github.com/golyze/golyze), a Go linter. Its ID is `golyze.golyze`. Its issues are in `golyze/golyze`. The ID and the oldest VS Code that `package.json` allows are visible to users, so do not change them as a side effect.

## Commands

Run commands inside the Nix dev shell, such as `nix develop --command pnpm install`, which installs the packages. The shell and CI, which has no Nix, read each version from the same place:

- Go: `.go-version`.
- Node.js: `devEngines` in `package.json`. pnpm installs it with the packages, so the shell has no `node` or `npm` of its own. Run `pnpm exec node`.
- pnpm: `packageManager` in `package.json`.

The Go and pnpm of nixpkgs only start these versions, so an old `flake.lock` does no harm, and nothing updates it. Without Nix, install the Go of `.go-version` and pnpm.

In CI, `.github/actions/setup` installs Node.js and pnpm. Before CI builds the `main` of golyze, it switches to the Go release that golyze's `go.mod` names, so the tests with `main` and `pnpm run test:vsix` run with that one.

- `pnpm run format`: Oxfmt, writes the files. CI runs `pnpm run format:check`.
- `pnpm run lint`: Oxlint, which takes the types from tsrs.
- `pnpm run typecheck`: tsrs, the port of the TypeScript compiler to Rust, for the extension and the tests.
- `pnpm run build`: bundles the extension into `dist`.
- `pnpm run test:window`: builds, then runs the whole extension without VS Code, in a few seconds. `pnpm run test:window link` runs only the tests whose name has `link`.
- `pnpm run test:properties`: runs the same way, for about a minute, with random programs, folders, links and orders of events. Run it alone, since its waits end too early on a busy machine. CI runs it on each pull request, and with another `SEED` every day.
- `pnpm test`: builds, then runs the tests in VS Code with the extension loaded from this directory.
- `pnpm run package`, then `pnpm run test:vsix`: builds `golyze.vsix`, with the same bytes for the same commit, installs it into an empty profile and runs the tests against it.

The last two download VS Code into `.vscode-test` and open its windows. `VSCODE_VERSION=minimum` runs them in the oldest VS Code that `package.json` allows, the default is the current one. On Linux without a display, run them with `xvfb-run -a`. All tests run the latest release of golyze, or the binary that `GOLYZE_BINARY` names. `pnpm test server` runs only the window `server` of `test/runTests.ts`. CI runs the tests in VS Code on Linux, with the latest release and with the `main` of golyze on each pull request, and with `main` every day (`.github/workflows/daily.yaml`).

## Dependencies

[publish.yaml](.github/workflows/publish.yaml) builds the file that users get without the packages of the tests, so the kind of a dependency in `package.json` has a meaning:

- `dependencies`: bundled into the extension. `esbuild.mjs` puts their licenses into the `.vsix` file.
- `optionalDependencies`: the tools that build, package and publish it.
- `devDependencies`: everything else, for the tests, the linter and the type check.

Renovate opens a pull request for a version that is three days old, as `renovate.json5` says, also for Go, Node.js and pnpm. `pnpm-workspace.yaml` makes pnpm refuse a younger one, also when it is an indirect package. It also lists the packages whose install scripts do not run, and an install fails when another package has one. Renovate does not update `actions.lock`: when its pull request changes a `uses:` line, run `gh actions-lock` on its branch and commit the lockfile.

## Tests

- `test/window` runs the bundled extension without VS Code: `vscode.ts` and `window.ts` stand in for the API, while the language client, the processes and golyze are the real ones, and waits are ten times shorter. `test/window/rules` has a test for each bug that was fixed. Fix a bug by adding one there first, and see it fail without the fix: `GOLYZE_BUNDLE` names another `extension.js` to run. `pnpm test` runs these tests too, with the Node.js of VS Code, which is older and differs, for example in `realpathSync`. `pnpm test none` runs only them. `test/window/properties` has the rules that hold for all inputs, such as that a closed window leaves no program behind. When a bug comes from an input or an event that they never try, add that to them too. A failure prints the smallest case that it found and the seed: write that case as a test in `rules`. What the API does is only as true as these two files, so what depends on VS Code itself, such as what it shows, belongs in `test/suite`.
- `test/harness` downloads VS Code and starts it with a new profile and a copy of a directory of `test/fixtures`. A new kind of run calls `runSuite` from there.
- `test/suite` holds the tests, which run inside VS Code with Mocha. `runSuite` takes the directories of `test/suite` to run.
- A window with several folders opens a `.code-workspace` file of `test/fixtures/folders`. A test adds and removes folders only after the first one: another first folder restarts the extensions, and the tests with them.
- The golyze on the `PATH` of a window is a script that notes each start and then becomes golyze. `test/suite/golyze.ts` reads these notes, so that a test can say which binary was started, and that none was.
- `test/suite/parity` and `test/suite/fixall` compare what VS Code shows and fixes with `golyze run` on `test/fixtures/parity`. It places the findings of `golyze run` as the documentation of `golyze lsp` says.
- `test/suite/messages.ts` notes the messages of the extension. It works only when the extension is loaded from this directory, so leave it out of the suites that `test/runVsix.ts` runs.

## Trust

golyze can run code of a repository, so it starts only in folders that the user trusts, and gets no other directory as `trusted`. A folder that is added to an open window starts nothing until the user has confirmed it in the question of `src/folders.ts`, unless it lies in one that has a server, also where links lead. A link can lead elsewhere later, so `mayStart` of `src/server.ts` compares where the folder leads with where it led when golyze was allowed in it: right before each start of a program, also after a crash, and before what is sent to a server that runs. When that has changed, the folder counts as just added. golyze gets the directory without links as `trusted`, since it looks up links again at each check. When VS Code restarts the extensions for it, as for the second folder of a window or a new first one, it counts as open from the start, and only the trust of VS Code decides. The extension is therefore active from the start of each trusted window, to know which folders were added, and starts nothing before a Go file is open or the restart command is used. Do not replace the question with `vscode.workspace.isTrusted`: when the user does not trust an added folder, VS Code adds it all the same, and `isTrusted` stays true until the extensions end, which a debug session holds up.

## GitHub Actions

`uses:` lines stay on version tags, and `.github/workflows/actions.lock` pins them to commits. After adding or changing a `uses:` line, run `gh actions-lock` and commit the updated lockfile. Use only actions of GitHub, ones that the workflows of `golyze/golyze` use too, and `golyze/release-action`.

## Releases

The extension has its own versions, which do not follow those of golyze. People install the `golyze.vsix` of the latest release, as `docs/install-from-file.md` says, so the name of the file stays.

Merging the release pull request, `chore(release): v<version>` from `release/next`, publishes the version. Nothing asks again after it.

1. After each push to `main` whose CI passed, [release.yaml](.github/workflows/release.yaml) updates that pull request with [golyze/release-action](https://github.com/golyze/release-action). Its input `paths` lists what the `.vsix` file is made of: a change of other files makes no release.
2. After the merge, the same workflow tags the first tip of `main` whose CI passes, and drafts the release.
3. It starts [publish.yaml](.github/workflows/publish.yaml), which builds the file from the tag, builds it again on other runners to compare the bytes, tests it on macOS and Linux, signs it and publishes it. The release and the tag cannot be changed afterwards.
4. That starts [marketplace.yaml](.github/workflows/marketplace.yaml), which checks the signature of the file of the newest release, publishes it on the Marketplace and compares what the Marketplace then serves. `v0.0.1` stays on GitHub only.

`package.json` holds the last version that was merged, and only the release pull request changes it. `0.0.x` goes up by a patch. A maintainer leaves `0.0.x` by setting `0.1.0` with `pnpm version --no-git-tag-version 0.1.0` in a pull request, whose merge releases that version.

- **When publishing fails** for a passing reason, re-run the failed jobs, or wait for the next push to `main`, which starts it again.
- **When the code is the cause**, fix it and release the next version. Delete the draft of the failed one only after the next version has its tag: a missing draft of the newest tag is created again.
- **When only the Marketplace fails**, the next successful CI run on `main` tries again. To try at once, run `gh workflow run marketplace.yaml --ref main`.
- **When a published version is bad**, release the next one with a fix or a revert. Only a version that harms its users is also deleted from the Marketplace by hand, after the next one is out.

The App `golyze-vscode-release` trusts `release.yaml` by its name and event, so do not rename the file or change its trigger without its policy. The Marketplace trusts `marketplace.yaml` by its name and the environment `release`, in the policy of the publisher `golyze`.

## Commits and PRs

Use Conventional Commits, also for the title of a PR, which becomes the commit on `main` and decides the next version. CI checks its form. Mark a breaking change with `!`. All committed artifacts are written in English.
