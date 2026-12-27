# golyze for VS Code

Shows the findings of [golyze](https://github.com/golyze/golyze), a Go linter, in the editor and in the Problems panel, and applies their fixes. It works next to the Go extension.

The extension runs the golyze that you have installed. It includes none and downloads none, so the editor can use the version that your project pins. The extension has its own versions, which do not follow those of golyze.

## Requirements

- VS Code 1.91 or later, on macOS or Linux. In WSL, over SSH and in containers, the extension runs on the remote side. Native Windows is not supported, because golyze has no release for it.
- [golyze](https://github.com/golyze/golyze#installation) v0.0.8 or later, the first that reads `.golyze.yaml`.
- A [`.golyze.yaml`](https://github.com/golyze/golyze#getting-started) in the project. Without one, golyze checks nothing.

## Install and update

Install [golyze](https://marketplace.visualstudio.com/items?itemName=golyze.golyze) from the Marketplace, in the Extensions view or with this command. VS Code then updates it by itself.

```sh
code --install-extension golyze.golyze
```

For WSL, SSH or a container, run the command in the terminal of the VS Code window that is connected to it.

### From a file

Each [release](https://github.com/golyze/golyze-vscode/releases) has the same file as the Marketplace, `golyze.vsix`, for all platforms:

```sh
curl -fLO https://github.com/golyze/golyze-vscode/releases/latest/download/golyze.vsix
code --install-extension golyze.vsix
```

To check that this repository built the file, run this between the two commands, with the [GitHub CLI](https://cli.github.com). Unlike the download, this needs a login: run `gh auth login` first, or set `GH_TOKEN`.

```sh
gh attestation verify golyze.vsix --repo golyze/golyze-vscode \
  --signer-workflow golyze/golyze-vscode/.github/workflows/publish.yaml \
  --source-ref refs/heads/main
```

VS Code 1.92 or later does not update an extension that was installed from a file. VS Code 1.91 updates it from the Marketplace. To keep the version of the file there, set `"extensions.autoUpdate": false` in your user settings before you install it, which turns off the automatic updates of all your extensions.

To update from a file, download and install it again, then reload the open windows with the command "Developer: Reload Window".

If your shell has no `code` command, run "Extensions: Install from VSIX..." from the Command Palette and choose the downloaded file.

## Trust

Checking a module can run code of its repository, such as its [Go rules](https://github.com/golyze/golyze/blob/main/docs/custom-rules.md). So the extension starts nothing in [Restricted Mode](https://code.visualstudio.com/docs/editor/workspace-trust). In a trusted window it starts golyze once a Go file is open, and golyze checks only modules whose root is in a folder that you have opened. When you open a folder below the `go.mod`, or a file of a module that is only linked into the folder, the extension offers to open the root of the module, or names the folder to open the files from when that root is open already.

## Fixes

A finding with a fix offers it in the Quick Fix menu. To apply the safe fixes of a file each time you save it, add this to your `settings.json`:

```json
{
  "[go]": {
    "editor.codeActionsOnSave": {
      "source.fixAll.golyze": "explicit"
    }
  }
}
```

gopls, which the Go extension runs, shows some of the same findings. [Findings that gopls shows too](https://github.com/golyze/golyze/blob/main/docs/editors.md#findings-that-gopls-shows-too) names them and what turns them off in gopls.

## Settings

| Setting       | Default | Meaning                                               |
| ------------- | ------- | ----------------------------------------------------- |
| `golyze.path` | empty   | The golyze to run. When empty, the one on the `PATH`. |

`golyze.path` is an absolute path, or becomes one after the extension has replaced these:

- `~/` at the start and `${userHome}`: your home directory
- `${workspaceFolder}`: the workspace folder that golyze is started for

Any other value is refused, such as `./bin/golyze` or `${env:HOME}/bin/golyze`. The extension then says why, and does not use the golyze on the `PATH` instead.

A workspace or a folder can have a value of its own, so a team can share one, such as `${workspaceFolder}/bin/golyze`, in `.vscode/settings.json`. The value in your user settings is not synchronized to other machines, and does not apply in remote windows.

golyze starts in the workspace folder, so a shim of a version manager such as mise picks the version of that folder.

## Commands

| Command                         | Meaning                                                                                                                                                                                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| golyze: Restart Language Server | Starts golyze again, or for the first time when no Go file was open yet. Run it after you have installed or updated golyze. It also asks again about added folders where golyze has not started. A change of `golyze.path` restarts golyze by itself. |

## Several folders

Each workspace folder has a golyze of its own, with its own `golyze.path`. When folders are nested, a module belongs to the innermost one that contains its root. When you add a folder to a window that has several, the extension asks before it starts golyze there, unless the folder lies in one that golyze already serves. It also asks when the folder is a symbolic link that leads out of that one. A folder that does not exist has no golyze. Run `golyze: Restart Language Server` once you have created it. When you add the second folder, or change which one is first, VS Code restarts its extensions, and only its own question about trust applies.

When modules of one `go.work` are open as separate folders, a finding that depends on a change in another module is updated only after you save that change. Open the directory of the `go.work` as one folder to avoid this.

## When something is wrong

The output channel "golyze" says which golyze was started, and has its log. Report problems in [golyze/golyze](https://github.com/golyze/golyze/issues).
