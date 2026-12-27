import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, install, waitForFinding } from '../golyze';
import { answerNext, messages, record } from '../messages';

const root = path.join(files.dir, 'ws');
const second = path.join(root, 'second');

/**
 * Adds a link to a package as a folder, starts golyze there, and opens a file of
 * the package in it. A button answers the message about that file.
 */
async function openThroughLink(dir: string, name: string, button?: string): Promise<string> {
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'part.go'), 'package part\n');
  const link = path.join(files.dir, name);
  symlinkSync(dir, link);
  answerNext('Start');
  const at = vscode.workspace.workspaceFolders?.length ?? 0;
  assert.ok(vscode.workspace.updateWorkspaceFolders(at, 0, { uri: vscode.Uri.file(link) }));
  await waitFor(() => messages.length > 0, 'the question about the folder');
  messages.length = 0;
  if (button !== undefined) {
    answerNext(button);
  }
  await open(path.join(link, 'part.go'));
  await waitFor(() => messages.length > 0, 'a message');
  await sleep(1000);
  return link;
}

suite('a folder that is a link to a part of a module', () => {
  const commands: unknown[][] = [];

  suiteSetup(async () => {
    const execute = vscode.commands.executeCommand;
    // The command would replace the window that the tests run in.
    Object.assign(vscode.commands, {
      executeCommand: (command: string, ...args: unknown[]) =>
        command === 'vscode.openFolder' ? commands.push([command, ...args]) : execute(command, ...args),
    });
    record();
    install(path.join(second, 'bin', 'golyze'));
    // A folder that is added before a Go file is open gets no question.
    await waitForFinding((await open(path.join(root, 'first', 'main.go'))).uri);
  });

  setup(() => {
    messages.length = 0;
    commands.length = 0;
  });

  test('is told with a button that opens the root of the module', async () => {
    const module = path.join(files.dir, 'whole');
    mkdirSync(module);
    writeFileSync(path.join(module, 'go.mod'), 'module example.com/whole\n\ngo 1.24\n');
    writeFileSync(path.join(module, '.golyze.yaml'), 'extends: [golyze:recommended]\n');

    const link = await openThroughLink(path.join(module, 'part'), 'part-link', 'Open Module Root');

    assert.deepEqual(messages, [
      `golyze needs the root of the module, ${module}, and does not check the files that belong to it in ${link}.`,
    ]);
    // In the same window, as when the package itself is open.
    assert.deepEqual(
      commands.map(([command, dir, options]) => [
        command,
        (dir as vscode.Uri).fsPath,
        (options as { forceNewWindow?: boolean } | undefined)?.forceNewWindow ?? false,
      ]),
      [['vscode.openFolder', module, false]],
    );
  });

  test('of a module that is open as a folder is told with that folder', async () => {
    const link = await openThroughLink(path.join(second, 'sub'), 'open-part-link');

    assert.deepEqual(messages, [
      `Open its files from the folder ${second}, which is open too. golyze needs the root of the module, ${second}, and does not check the files that belong to it in ${link}.`,
    ]);
    assert.deepEqual(commands, []);
  });
});
