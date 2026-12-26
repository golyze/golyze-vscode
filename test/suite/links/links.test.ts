import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, install, serverStarts, starts } from '../golyze';
import { answerNext, messages, record } from '../messages';

const root = path.join(files.dir, 'ws');
const first = path.join(root, 'first');
const second = path.join(root, 'second');
const third = path.join(root, 'third');
const part = path.join(first, 'part');

/** The directories in which a server was started, where links lead. */
function served(): string[] {
  return serverStarts()
    .map(({ cwd }) => cwd)
    .sort();
}

/** Adds a link in the first folder as a folder of the window. */
function addLink(name: string, target: string): void {
  const link = path.join(first, name);
  symlinkSync(target, link);
  const count = vscode.workspace.workspaceFolders?.length ?? 0;
  assert.ok(vscode.workspace.updateWorkspaceFolders(count, 0, { uri: vscode.Uri.file(link) }));
}

// These have a window of their own: on macOS, VS Code can miss changes of files
// once a link was open as a folder, which other tests wait for.
suite('a link in a folder that is added as one', () => {
  suiteSetup(async () => {
    record();
    install(path.join(second, 'bin', 'golyze'));
    await open(path.join(first, 'main.go'));
    await waitFor(() => served().length === 2, 'the servers');
  });

  test('gets a server without a question when it stays in the folder', async () => {
    addLink('inside', part);
    await waitFor(() => served().length === 3, 'the server of the link');
    assert.deepEqual(served(), [first, part, second]);
    assert.deepEqual(messages, []);
  });

  test('is asked about when it leads out of the folder', async () => {
    addLink('outside', third);
    await sleep(3000);
    assert.deepEqual(
      starts().filter(({ cwd }) => cwd === third),
      [],
    );
    assert.deepEqual(messages.splice(0), [
      `golyze can run code of "${path.join(first, 'outside')}", such as its Go rules. Start it there?`,
    ]);
    answerNext('Start');
    await vscode.commands.executeCommand('golyze.restartServer');
    await waitFor(() => served().includes(third), 'the server of the link');
  });
});
