import { homedir } from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { quotedIfNeeded } from './message';

/** The path of a folder as messages write it, with ~ for the home directory. */
export function shortPathOf(folder: vscode.WorkspaceFolder): string {
  const { fsPath } = folder.uri;
  const home = homedir();
  return fsPath === home || fsPath.startsWith(home + path.sep) ? `~${fsPath.slice(home.length)}` : fsPath;
}

/**
 * What a message calls a folder: its name, or its path when another folder of the
 * window has that name too. One with a comma is in quotes, since messages list folders.
 */
export function labelOf(folder: vscode.WorkspaceFolder): string {
  const shared = vscode.workspace.workspaceFolders?.some(
    (other) => other.name === folder.name && other.uri.toString() !== folder.uri.toString(),
  );
  return quotedIfNeeded(shared ? shortPathOf(folder) : folder.name);
}
