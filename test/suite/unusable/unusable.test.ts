import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { golyze, open, waitFor } from '../extension';
import { files, install, onPath, serverStarts } from '../golyze';
import { messages, record } from '../messages';

const second = path.join(files.dir, 'ws', 'second');

const noneOnPath = 'There is no golyze on the PATH. Install it, or set golyze.path.';
const wrongPath =
  `golyze.path cannot be used in the folder ${second}. Value: "\${workspaceFolder}/bin/golyze". ` +
  `Path: ${second}/bin/golyze. Reason: there is no such file. ` +
  'It has to be an absolute path, or become one after ~/ at the start, ${userHome} and ${workspaceFolder} are replaced.';

suite('several folders without a golyze', () => {
  suiteSetup(record);

  test('are not told before a Go file is open', async () => {
    await waitFor(() => golyze().isActive, 'the activation of golyze');
    await open('golyze.yaml');
    await sleep(2000);
    assert.deepEqual(messages, []);
  });

  test('are told in one message', async () => {
    await open('main.go');
    await waitFor(() => messages.length > 0, 'a message');
    await open(path.join(second, 'main.go'));
    await sleep(2000);
    assert.deepEqual(messages, [
      `golyze did not start in first, third: ${noneOnPath} golyze did not start in second: ${wrongPath}`,
    ]);
    assert.deepEqual(serverStarts(), []);
  });

  test('do not include one that has a golyze', async () => {
    messages.length = 0;
    install(path.join(second, 'bin', 'golyze'));
    await vscode.commands.executeCommand('golyze.restartServer');
    await sleep(1000);
    assert.deepEqual(messages, [`golyze did not start in first, third: ${noneOnPath}`]);
    install(onPath);
    messages.length = 0;
    await vscode.commands.executeCommand('golyze.restartServer');
    await sleep(1000);
    assert.deepEqual(messages, []);
    assert.equal(new Set(serverStarts().map(({ cwd }) => cwd)).size, 3);
  });
});
