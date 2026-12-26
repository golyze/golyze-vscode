import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, log, serverStarts, waitForFinding } from '../golyze';
import { messages, record } from '../messages';

const first = path.join(files.dir, 'ws', 'first');
const api = path.join(files.dir, 'ws', 'api');

suite('a workspace folder that does not exist', () => {
  suiteSetup(record);

  test('has no server and is only noted in the log', async () => {
    await waitForFinding((await open('main.go')).uri);
    await sleep(2000);
    assert.deepEqual(messages, []);
    assert.deepEqual(
      serverStarts().map(({ cwd }) => cwd),
      [first],
    );
    await waitFor(() => log().includes(`No server in ${api}: there is no such directory.`), 'the line in the log');
  });

  test('gets a server from the command once it is there', async () => {
    mkdirSync(api);
    await vscode.commands.executeCommand('golyze.restartServer');
    await waitFor(() => serverStarts().some(({ cwd }) => cwd === api), 'a server in the folder');
    assert.deepEqual(messages, []);
  });
});
