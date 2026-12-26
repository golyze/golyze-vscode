import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, install, onPath, serverStarts, starts, waitForFinding } from '../golyze';
import { answerNext, messages, record } from '../messages';

suite('no golyze on the PATH', () => {
  const opened: string[] = [];

  suiteSetup(() => {
    record();
    Object.assign(vscode.env, {
      openExternal: (uri: vscode.Uri) => Promise.resolve(opened.push(uri.toString(true)) > 0),
    });
  });

  test('is told once, with a link to the installation', async () => {
    answerNext('Show Installation');
    await open('main.go');
    await waitFor(() => messages.length > 0, 'a message');
    await open(path.join('greet', 'greet.go'));
    await sleep(2000);
    assert.deepEqual(messages, ['There is no golyze on the PATH. Install it, or set golyze.path.']);
    assert.deepEqual(opened, ['https://github.com/golyze/golyze#installation']);
  });

  test('a golyze without a server is told once', async () => {
    messages.length = 0;
    install(onPath, files.withoutServer);
    await vscode.commands.executeCommand('golyze.restartServer');
    await open('main.go');
    await sleep(2000);
    assert.deepEqual(messages, [
      `The golyze on the PATH, ${onPath}, cannot be used: it has no \`golyze lsp\`, which came with v0.0.4.`,
    ]);
    assert.deepEqual(serverStarts(), []);
    assert.equal(starts().length, 1);
  });

  test('the command starts one that was installed since', async () => {
    messages.length = 0;
    install(onPath);
    await vscode.commands.executeCommand('golyze.restartServer');
    await waitForFinding((await open('main.go')).uri);
    assert.deepEqual(messages, []);
  });
});
