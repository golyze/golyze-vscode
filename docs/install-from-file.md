# Install from a file

Each [release](https://github.com/golyze/golyze-vscode/releases) has the same file as the [Marketplace](https://marketplace.visualstudio.com/items?itemName=golyze.golyze), `golyze.vsix`, for all platforms.

## Install

```sh
curl -fLO https://github.com/golyze/golyze-vscode/releases/latest/download/golyze.vsix
code --install-extension golyze.vsix
```

If your shell has no `code` command, run "Extensions: Install from VSIX..." from the Command Palette and choose the downloaded file. For WSL, SSH or a container, run the commands in the terminal of the VS Code window that is connected to it.

## Verify

To check that this repository built the file, run this before you install it, with the [GitHub CLI](https://cli.github.com):

```sh
gh attestation verify golyze.vsix --repo golyze/golyze-vscode \
  --signer-workflow golyze/golyze-vscode/.github/workflows/publish.yaml \
  --source-ref refs/heads/main
```

Unlike the download, this needs a login: run `gh auth login` first, or set `GH_TOKEN`.

## Update

Download and install the file again, then reload the open windows with the command "Developer: Reload Window".

VS Code 1.92 or later does not update an extension that was installed from a file. VS Code 1.91 updates it from the Marketplace. To keep the version of the file there, set `"extensions.autoUpdate": false` in your user settings before you install it. This turns off the automatic updates of all your extensions.
