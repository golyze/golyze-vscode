import * as vscode from 'vscode';
import { FolderServers } from './folders';
import { showInformation, text } from './message';
import { endBeforeClosing } from './server';

let servers: FolderServers | undefined;

export function activate(context: vscode.ExtensionContext): void {
  // Not one of context.subscriptions: VS Code disposes those while deactivate
  // still ends the servers, and a write to a disposed channel throws.
  const log = vscode.window.createOutputChannel('golyze', { log: true });
  context.subscriptions.push(
    vscode.commands.registerCommand('golyze.restartServer', async () => {
      if (servers?.size) {
        await servers.restart();
      } else {
        void showInformation(text`golyze checks the files of a trusted folder. Open one first.`);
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

export async function deactivate(): Promise<void> {
  // stop() comes first: it keeps further servers from starting.
  await Promise.all([servers?.stop(), endBeforeClosing()]);
}
