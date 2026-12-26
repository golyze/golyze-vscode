import * as vscode from 'vscode';
import { FolderServers } from './folders';

let servers: FolderServers | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('golyze', { log: true });
  context.subscriptions.push(
    log,
    vscode.commands.registerCommand('golyze.restartServer', async () => {
      if (servers?.size) {
        await servers.restart();
      } else {
        void vscode.window.showInformationMessage('golyze checks the files of a trusted folder. Open one first.');
      }
    }),
  );
  const begin = () => {
    servers = new FolderServers(log);
    context.subscriptions.push(servers);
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
  return servers?.stop();
}
