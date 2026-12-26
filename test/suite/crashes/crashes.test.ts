import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { chmodSync, copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, findings, install, isRunning, log, serverStarts, waitForFinding, waitForServer } from '../golyze';
import { messages, record } from '../messages';

suite('a golyze that fails in one of several folders', () => {
  const first = path.join(files.dir, 'ws', 'first');
  const second = path.join(files.dir, 'ws', 'second');
  let document: vscode.TextDocument;

  suiteSetup(async () => {
    record();
    // The settings of the folder name it.
    install(path.join(second, 'bin', 'golyze'));
    await open(path.join(first, 'main.go'));
    // VS Code asks the server of the file in front for code actions, so that one
    // can die during a write.
    document = await open(path.join(second, 'main.go'));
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

  test('is started again when it dies while it is written to', async () => {
    const before = serverStarts().length;
    await setSecondPath(install(path.join(files.dir, 'written', 'golyze')));
    const server = await waitForServer(before);
    await waitForFinding(document.uri);
    const since = log().length;
    process.kill(server.pid, 'SIGSTOP');
    // More than a pipe holds, so that the write does not end.
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(0, 0), `//${'x'.repeat(4_000_000)}\n`);
    await vscode.workspace.applyEdit(edit);
    await sleep(1000);
    process.kill(server.pid, 'SIGKILL');
    const next = await waitForServer(before + 1);
    assert.equal(next.cwd, second);
    await waitFor(() => findings(document.uri)[0]?.range.start.line === 5, 'the finding in its new line');
    assert.ok(log().slice(since).includes('EPIPE'), 'no write was pending');
    assert.deepEqual(messages, []);
    await vscode.commands.executeCommand('workbench.action.files.revert');
  });

  test('is started again when it is written to after its input has closed', async () => {
    const before = serverStarts().length;
    // The extension takes spawn from the same module.
    const { spawn } = childProcess;
    let child: childProcess.ChildProcess | undefined;
    const noted = (...args: Parameters<typeof spawn>) => (child = spawn(...args));
    Object.assign(childProcess, { spawn: noted });
    try {
      await setSecondPath(install(path.join(files.dir, 'closed', 'golyze')));
      await waitForServer(before);
    } finally {
      Object.assign(childProcess, { spawn });
    }
    await waitForFinding(document.uri);
    const since = log().length;
    assert.ok(child?.pid && child.stdin);
    process.kill(child.pid, 'SIGSTOP');
    // The client learns of the end by this event. When a server dies, a write can
    // come before it, but only sometimes.
    const { stdin } = child;
    const emit = stdin.emit.bind(stdin);
    stdin.emit = (event: string, ...args: unknown[]) => event === 'close' || emit(event, ...args);
    stdin.destroy();
    void vscode.commands.executeCommand('vscode.executeCodeActionProvider', document.uri, new vscode.Range(0, 0, 1, 0));
    const next = await waitForServer(before + 1);
    assert.equal(next.cwd, second);
    await waitForFinding(document.uri);
    const added = log().slice(since);
    assert.ok(added.includes('Cannot call write after a stream was destroyed'), added);
    assert.deepEqual(messages, []);
  });

  test('is told with the folder when it writes something else than the protocol', async () => {
    const golyze = install(path.join(files.dir, 'garbled', 'real'));
    const flag = path.join(files.dir, 'garbled', 'now');
    const file = path.join(files.dir, 'garbled', 'golyze');
    const garble = `for i in $(seq 300); do [ -e '${flag}' ] && break; sleep 0.1; done; printf 'Content-Type: x\\r\\n\\r\\n'`;
    writeFileSync(file, `#!/bin/sh\n[ "$2" ] || { ${garble}; } &\nexec '${golyze}' "$@"\n`);
    chmodSync(file, 0o755);
    const before = serverStarts().length;
    await setSecondPath(file);
    const server = await waitForServer(before);
    await waitForFinding(document.uri);
    const since = log().length;
    writeFileSync(flag, '');
    await waitFor(() => messages.length > 0, 'a message');
    await waitFor(() => !isRunning(server.pid), 'the end of the server');
    await sleep(1000);
    assert.deepEqual(messages, [`${file} lsp was stopped in second, because it wrote invalid output.`]);
    assert.deepEqual(findings(document.uri), []);
    assert.equal(serverStarts().length, before + 1);
    // What the client library says about it, which only the log has.
    assert.ok(log().slice(since).includes('Header must provide a Content-Length property.'), log().slice(since));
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

  test('is told only about the crashes when golyze ends as soon as it is ready', async () => {
    const answer = '{"jsonrpc":"2.0","id":0,"result":{"capabilities":{"textDocumentSync":2}}}';
    // The client takes the server for a running one, and writes to it.
    await crashThen(
      'answering',
      `{ read -r line; printf 'Content-Length: %s\\r\\n\\r\\n%s' ${answer.length} '${answer}'; exit; }`,
    );
    await waitFor(() => messages.includes(crashed), crashed);
    await sleep(2000);
    assert.deepEqual(messages, [crashed]);
  });

  test('is told only about the crashes when golyze is ready but closes its input', async () => {
    const pids = path.join(files.dir, 'deaf.pids');
    const answer = '{"jsonrpc":"2.0","id":0,"result":{"capabilities":{"textDocumentSync":2}}}';
    // The first message to a server that is ready fails, so its start does too.
    await crashThen(
      'deaf',
      `{ echo $$ >>'${pids}'; sleep 0.3; exec <&-; printf 'Content-Length: %s\\r\\n\\r\\n%s' ${answer.length} '${answer}'; exec sleep 100; }`,
    );
    await waitFor(() => messages.includes(crashed), crashed);
    await sleep(2000);
    assert.deepEqual(messages, [crashed]);
    const servers = readFileSync(pids, 'utf8').trim().split('\n').map(Number);
    assert.equal(servers.length, 4);
    assert.deepEqual(servers.filter(isRunning), []);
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
