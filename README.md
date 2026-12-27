# golyze for VS Code

[![Marketplace version](https://flat.badgen.net/vs-marketplace/v/golyze.golyze?label=Marketplace&labelColor=3b434d&color=646c76)](https://marketplace.visualstudio.com/items?itemName=golyze.golyze)
[![CI status of main](https://img.shields.io/github/actions/workflow/status/golyze/golyze-vscode/ci.yaml?branch=main&label=CI&style=flat-square&labelColor=3b434d)](https://github.com/golyze/golyze-vscode/actions/workflows/ci.yaml?query=branch%3Amain)
[![License: MIT](https://img.shields.io/github/license/golyze/golyze-vscode?style=flat-square&labelColor=3b434d&color=646c76)](LICENSE)

Lint Go with [golyze](https://github.com/golyze/golyze) in the editor, and fix what it finds. The extension works next to the Go extension and runs the golyze that you have installed.

![A Go file in VS Code with two findings of golyze underlined, the Quick Fix menu of one open, and both listed in the Problems panel](docs/images/findings.png)

- **Findings where you work:** in the editor and the Problems panel, each time you open or save a Go file.
- **Only what is new:** violations that your project has recorded in its baseline stay hidden.
- **Fixes:** one at a time from the Quick Fix menu, or all safe ones of a file on save.
- **Your project's setup:** its version of golyze, its `.golyze.yaml` and its own Go rules.

## Quick start

1. Install golyze, for example with [Homebrew](https://brew.sh). There are [other ways](https://github.com/golyze/golyze#installation) too.

   ```sh
   brew install golyze/tap/golyze
   ```

2. Install [this extension](https://marketplace.visualstudio.com/items?itemName=golyze.golyze) from the Extensions view, or with a command:

   ```sh
   code --install-extension golyze.golyze
   ```

3. If your module has no `.golyze.yaml` yet, run this in it:

   ```sh
   golyze init
   ```

4. Open the root of the module in VS Code, trust it, and open a Go file.

`golyze init` records the violations that are there already, so the editor shows none of them at first. `golyze baseline` lists them.

## Fixes

A finding with a fix has it in the Quick Fix menu. "(suggestion)" at the end means that the fix may change what the code does, so look at the result.

To keep a finding instead, choose `Add //golyze:ignore <rule>` in the same menu, and type the reason where the cursor then is. This needs golyze v0.0.9 or later.

To apply the safe fixes of a file each time you save it, add this to your `settings.json`:

```json
{
  "[go]": {
    "editor.codeActionsOnSave": {
      "source.fixAll.golyze": "explicit"
    }
  }
}
```

## Settings

| Setting       | Default | Meaning                                               |
| ------------- | ------- | ----------------------------------------------------- |
| `golyze.path` | empty   | The golyze to run. When empty, the one on the `PATH`. |

The path is absolute, or starts with one of these:

- `~/` or `${userHome}`: your home directory
- `${workspaceFolder}`: the workspace folder that golyze is started for

A team can share a value in `.vscode/settings.json`, such as `${workspaceFolder}/bin/golyze`. One in your user settings does not apply in remote windows, and is not synchronized to other machines. For a version that mise pins, see [A golyze that the project pins](https://github.com/golyze/golyze/blob/main/docs/editors.md#a-golyze-that-the-project-pins).

## Commands

| Command                         | Meaning                                                    |
| ------------------------------- | ---------------------------------------------------------- |
| golyze: Restart Language Server | Starts golyze again. Run it after you have updated golyze. |

## Trust

Trust only a repository whose code you would run. Checking it can run its [Go rules](https://github.com/golyze/golyze/blob/main/docs/custom-rules.md), and its settings can name the program that runs as golyze. In [Restricted Mode](https://code.visualstudio.com/docs/editor/workspace-trust), the extension starts nothing.

## Troubleshooting

**No findings?** Open the output channel "golyze", which says what was started and checked, and look for these:

- No `.golyze.yaml` applies to the module. Without one, golyze checks nothing.
- The violations are in the baseline. `golyze baseline` lists them.
- The window is in Restricted Mode.
- The root of the module, where its `go.mod` is, is not in a folder that you have opened. A link to it is not enough. The extension then says which folder to open.

**Findings twice?** gopls shows some of the same ones. [Turn them off in gopls](https://github.com/golyze/golyze/blob/main/docs/editors.md#findings-that-gopls-shows-too).

**Something else?** Report it in [golyze/golyze](https://github.com/golyze/golyze/issues), with the log of the output channel.

## Requirements

- VS Code 1.91 or later, on macOS or Linux. In WSL, over SSH and in containers, install both golyze and the extension on the remote side, with the commands above in the terminal of the VS Code window that is connected to it. Native Windows is not supported.
- golyze v0.0.8 or later, the first that reads `.golyze.yaml`.

## Several folders

Each workspace folder has a golyze of its own. Open the modules of one `go.work` as one folder. [Several folders](docs/several-folders.md) says why, and what happens when you add a folder.

## From a file

Each [release](https://github.com/golyze/golyze-vscode/releases) has the extension as `golyze.vsix`. [Install from a file](docs/install-from-file.md) says how to install, verify and update it.

## License

Copyright (c) 2026 wadackel

The extension is licensed under the [MIT license](LICENSE). The packages that it contains stay under their own licenses, listed in its file `dist/licenses.txt`.
