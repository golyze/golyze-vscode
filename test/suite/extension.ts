import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';

export function golyze(): vscode.Extension<unknown> {
  const extension = vscode.extensions.getExtension('golyze.golyze');
  assert.ok(extension, 'VS Code does not list golyze.golyze');
  return extension;
}

/** Opens a file, by default of the first folder, in an editor. */
export async function open(file: string): Promise<vscode.TextDocument> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'no folder is open');
  const document = await vscode.workspace.openTextDocument(path.resolve(folder.uri.fsPath, file));
  await vscode.window.showTextDocument(document);
  return document;
}

/** Polls until condition holds, and fails after 30 seconds. */
export async function waitFor(condition: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await condition())) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await sleep(100);
  }
}
