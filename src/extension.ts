import * as vscode from 'vscode';
import { FolderServer } from './server';

let server: FolderServer | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('golyze', { log: true });
  context.subscriptions.push(
    log,
    vscode.commands.registerCommand('golyze.restartServer', async () => {
      if (server) {
        await server.restart();
      } else {
        void vscode.window.showInformationMessage('golyze checks the files of a trusted folder. Open one first.');
      }
    }),
  );
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    return;
  }
  const begin = () => {
    const started = new FolderServer(folder, log);
    server = started;
    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('golyze.path', folder)) {
          void started.restart();
        }
      }),
    );
    void started.restart();
  };
  // VS Code does not enable the extension in Restricted Mode, unless the user's
  // extensions.supportUntrustedWorkspaces says so.
  if (vscode.workspace.isTrusted) {
    begin();
  } else {
    context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(begin));
  }
}

export function deactivate(): Promise<void> | undefined {
  return server?.stop();
}
