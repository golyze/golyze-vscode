import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, install, log, serverStarts, waitForFinding, waitForServer } from '../golyze';
import { messages, record } from '../messages';

suite('a golyze that fails in one of several folders', () => {
  const first = path.join(files.dir, 'ws', 'first');
  const second = path.join(files.dir, 'ws', 'second');
  let document: vscode.TextDocument;

  suiteSetup(async () => {
    record();
    // The settings of the folder name it.
    install(path.join(second, 'bin', 'golyze'));
    document = await open(path.join(second, 'main.go'));
    // VS Code asks the server of the active file for code actions. A server that
    // dies during such a write is not restarted, so the file in front is another.
    await open(path.join(first, 'main.go'));
    await waitFor(() => serverStarts().length === 2, 'both servers');
    await waitForFinding(document.uri);
  });

  setup(() => {
    messages.length = 0;
  });

  test('is told with the folder when it crashes for good', async () => {
    let server = serverStarts().find((start) => start.cwd === second);
    assert.ok(server);
    // The client restarts it four times, and gives up at the fifth crash.
    for (let crashes = 1; crashes <= 5; crashes++) {
      const before = serverStarts().length;
      process.kill(server.pid, 'SIGKILL');
      if (crashes < 5) {
        server = await waitForServer(before);
        await waitForFinding(document.uri);
      }
    }
    await waitFor(() => messages.length > 0, 'a message');
    assert.deepEqual(messages, [
      'The golyze server in second crashed 5 times in the last 3 minutes. The server will not be restarted. See the output for more information.',
    ]);
    assert.ok(log().includes(`lsp ended with SIGKILL in ${second}`), log());
  });

  test('is told with the folder when it does not start', async () => {
    const file = path.join(files.dir, 'ends');
    writeFileSync(file, '#!/bin/sh\n[ "$2" ] || exit 3\n');
    chmodSync(file, 0o755);
    await vscode.workspace
      .getConfiguration('golyze', vscode.Uri.file(second))
      .update('path', file, vscode.ConfigurationTarget.WorkspaceFolder);
    await waitFor(() => messages.length > 0, 'a message');
    assert.deepEqual(messages, [`${file} lsp did not start in second.`]);
  });
});
