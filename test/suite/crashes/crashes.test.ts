import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, install, isRunning, log, serverStarts, waitForFinding, waitForServer } from '../golyze';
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

  /**
   * Gives the second folder a golyze whose first server works, and whose later
   * ones run `again`, then kills the first one.
   */
  async function crashThen(name: string, again: string): Promise<string> {
    const golyze = install(path.join(files.dir, name, 'real'));
    const flag = path.join(files.dir, name, 'started');
    const file = path.join(files.dir, name, 'golyze');
    const script = `[ "$2" ] || { [ ! -e '${flag}' ] || ${again}; touch '${flag}'; }`;
    writeFileSync(file, `#!/bin/sh\n${script}\nexec '${golyze}' "$@"\n`);
    chmodSync(file, 0o755);
    const before = serverStarts().length;
    await setSecondPath(file);
    const server = await waitForServer(before);
    await waitForFinding(document.uri);
    process.kill(server.pid, 'SIGKILL');
    return file;
  }

  function setSecondPath(value: string): Thenable<void> {
    return vscode.workspace
      .getConfiguration('golyze', vscode.Uri.file(second))
      .update('path', value, vscode.ConfigurationTarget.WorkspaceFolder);
  }

  /** Waits for the message, and checks that no other one comes with it. */
  async function toldOnly(message: string, since: number): Promise<void> {
    await waitFor(() => messages.includes(message), message);
    await sleep(2000);
    assert.deepEqual(messages, [message]);
    // What the client library says about a failed restart, which only the log has.
    const added = log().slice(since);
    assert.ok(added.includes("golyze client: couldn't create connection to server."), added);
    assert.ok(added.includes('Restarting server failed'), added);
  }

  const crashed =
    'The golyze server in second crashed 5 times in the last 3 minutes. The server will not be restarted. See the output for more information.';

  test('is told only about the crashes when every restart fails', async () => {
    const since = log().length;
    await crashThen('ending', 'exit 1');
    await toldOnly(crashed, since);
  });

  test('is told only about the crashes when golyze ends before it is written to', async () => {
    const golyze = path.join(files.dir, 'replaced', 'golyze');
    const before = serverStarts().length;
    await setSecondPath(install(golyze));
    const server = await waitForServer(before);
    await waitForFinding(document.uri);
    const since = log().length;
    // A native program ends so soon that the client writes to a closed pipe, which
    // it takes for an error of the connection.
    rmSync(golyze);
    copyFileSync('/usr/bin/false', golyze);
    process.kill(server.pid, 'SIGKILL');
    await toldOnly(crashed, since);
  });

  test('is told that it did not start when no process can be started again', async () => {
    const golyze = path.join(files.dir, 'removed', 'golyze');
    const before = serverStarts().length;
    await setSecondPath(install(golyze));
    const server = await waitForServer(before);
    await waitForFinding(document.uri);
    const since = log().length;
    rmSync(golyze);
    process.kill(server.pid, 'SIGKILL');
    await toldOnly(`${golyze} lsp did not start in second.`, since);
  });

  test('is told that it did not start when the restarted server refuses and stays', async () => {
    const pid = path.join(files.dir, 'refusing.pid');
    const answer = '{"jsonrpc":"2.0","id":0,"error":{"code":1,"message":"no"}}';
    const since = log().length;
    const file = await crashThen(
      'refusing',
      `{ echo $$ >'${pid}'; sleep 0.5; printf 'Content-Length: %s\\r\\n\\r\\n%s' ${answer.length} '${answer}'; sleep 0.2; printf 'Content-Type: x\\r\\n\\r\\n'; exec sleep 100; }`,
    );
    await toldOnly(`${file} lsp did not start in second.`, since);
    await waitFor(() => !isRunning(Number(readFileSync(pid, 'utf8'))), 'the end of the server');
  });
});
