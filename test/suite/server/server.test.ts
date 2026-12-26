import assert from 'node:assert/strict';
import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import {
  files,
  findings,
  folder,
  install,
  isRunning,
  log,
  onPath,
  processes,
  serverStarts,
  setPath,
  starts,
  waitForFinding,
  waitForServer,
} from '../golyze';
import { messages, record } from '../messages';

const forms =
  'It has to be an absolute path, or become one after ~/ at the start, ${userHome} and ${workspaceFolder} are replaced.';

suite('server', () => {
  let document: vscode.TextDocument;

  suiteSetup(async () => {
    // The extension runs in this process, so VS Code itself keeps the real one.
    process.env.HOME = path.join(files.dir, 'home');
    record();
    document = await open('main.go');
    await waitForServer(0);
    await waitForFinding(document.uri);
  });

  setup(() => {
    messages.length = 0;
  });

  /**
   * Puts a file that the server does not check in front. VS Code asks the server
   * of the file in front for code actions, and a server that dies during such a
   * write is not restarted. main.go stays open in its own tab.
   */
  async function putAside(): Promise<void> {
    const other = await vscode.workspace.openTextDocument(path.join(folder().uri.fsPath, 'go.mod'));
    await vscode.window.showTextDocument(other, { preview: false });
  }

  /** Calls change, and checks that a new server took the place of the last one. */
  async function replaced(change: () => Thenable<unknown>, binary: string): Promise<void> {
    const before = serverStarts();
    await change();
    const server = await waitForServer(before.length);
    assert.equal(server.file, binary);
    assert.equal(server.cwd, folder().uri.fsPath);
    assert.deepEqual(
      before.filter((old) => isRunning(old.pid)),
      [],
      'an old server runs',
    );
    await waitForFinding(document.uri);
    await waitFor(() => processes().length === 1, 'the end of the checks');
    assert.deepEqual(processes(), [server.pid]);
    assert.deepEqual(messages, []);
  }

  test('the command restarts it', async () => {
    await replaced(() => vscode.commands.executeCommand('golyze.restartServer'), onPath);
  });

  test('restarts that follow each other leave one server', async () => {
    const before = serverStarts().length;
    await Promise.all([1, 2, 3].map(() => vscode.commands.executeCommand('golyze.restartServer')));
    const last = serverStarts().at(-1);
    assert.ok(last && serverStarts().length > before);
    await waitForFinding(document.uri);
    await waitFor(() => processes().length === 1, 'the end of the checks');
    assert.deepEqual(processes(), [last.pid]);
    assert.deepEqual(messages, []);
  });

  suite('golyze.path', () => {
    test('as an absolute path', async () => {
      const binary = install(path.join(files.dir, 'absolute', 'golyze'));
      await replaced(() => setPath(binary), binary);
    });

    test('with ~/', async () => {
      const binary = install(path.join(homedir(), 'tilde', 'golyze'));
      await replaced(() => setPath('~/tilde/golyze'), binary);
    });

    test('with ${userHome}', async () => {
      const binary = install(path.join(homedir(), 'variable', 'golyze'));
      await replaced(() => setPath('${userHome}/variable/golyze'), binary);
    });

    test('with ${workspaceFolder}', async () => {
      const binary = install(path.join(folder().uri.fsPath, 'bin', 'golyze'));
      await replaced(() => setPath('${workspaceFolder}/bin/golyze'), binary);
    });

    /** Sets a value that cannot be used, and checks the message and that nothing runs. */
    async function refused(value: string, binary: string, reason: string): Promise<void> {
      const before = serverStarts().length;
      await setPath(value);
      await waitFor(() => messages.length > 0, 'a message');
      await open(path.join('greet', 'greet.go'));
      await open('main.go');
      await sleep(1000);
      assert.deepEqual(messages, [
        `golyze.path cannot be used. ` +
          `Value: ${JSON.stringify(value)}. Path: ${binary}. Reason: ${reason}. ${forms}`,
      ]);
      assert.equal(serverStarts().length, before);
      assert.deepEqual(processes(), []);
      assert.deepEqual(vscode.languages.getDiagnostics(document.uri), []);
    }

    const env = '${env:HOME}/golyze';
    const named = '${workspaceFolder:ws}/golyze';
    for (const [value, reason] of [
      ['./bin/golyze', 'it is not an absolute path'],
      ['golyze', 'it is not an absolute path'],
      [env, 'golyze does not replace ${env:HOME}'],
      [named, 'golyze does not replace ${workspaceFolder:ws}'],
    ]) {
      test(`refuses ${value}`, async () => {
        const before = starts().length;
        await refused(value, value, reason);
        assert.equal(starts().length, before);
      });
    }

    test('refuses a file that does not exist', async () => {
      const file = path.join(files.dir, 'nowhere', 'golyze');
      await refused(file, file, 'there is no such file');
    });

    test('of the oldest golyze with a server', async () => {
      const binary = install(path.join(files.dir, 'oldest', 'golyze'), files.oldest);
      await replaced(() => setPath(binary), binary);
    });

    test('refuses a program that fails, with what it says', async () => {
      const file = path.join(files.dir, 'broken', 'golyze');
      mkdirSync(path.dirname(file));
      writeFileSync(file, '#!/bin/sh\necho "usage: other" >&2\nexit 2\n');
      chmodSync(file, 0o755);
      await refused(file, file, '`golyze lsp --help` failed there: usage: other');
    });

    test('refuses a golyze without a server', async () => {
      const file = install(path.join(files.dir, 'old', 'golyze'), files.withoutServer);
      await refused(file, file, 'it has no `golyze lsp`, which came with v0.0.4');
    });

    /** Writes a program that says it has a server and then runs script in place of it. */
    function pretend(name: string, script: string): string {
      const file = path.join(files.dir, name, 'golyze');
      mkdirSync(path.dirname(file));
      writeFileSync(file, `#!/bin/sh\n[ "$2" ] || ${script}\n`);
      chmodSync(file, 0o755);
      return file;
    }

    test('of a server that ends at once is told once', async () => {
      const file = pretend('ends', 'exit 3');
      await setPath(file);
      await waitFor(() => messages.length > 0, 'a message');
      await sleep(1000);
      assert.deepEqual(messages, [`${file} lsp did not start.`]);
    });

    test('of a server that writes to stdout is told, and ends it', async () => {
      const golyze = install(path.join(files.dir, 'wrapped', 'golyze'));
      const file = pretend('noisy', `{ echo hello; exec '${golyze}' lsp; }`);
      const before = serverStarts().length;
      await setPath(file);
      await waitFor(() => messages.length > 0, 'a message');
      await waitForServer(before);
      await waitFor(() => processes().length === 0, 'the end of the server');
      assert.deepEqual(messages, [`${file} lsp did not start.`]);
    });

    test('of a server that writes to stdout after a crash leaves no restarted one', async () => {
      const golyze = install(path.join(files.dir, 'relapsed', 'golyze'));
      const flag = path.join(files.dir, 'relapsed', 'started');
      const file = pretend('relapses', `{ [ ! -e '${flag}' ] || echo hello; touch '${flag}'; exec '${golyze}' lsp; }`);
      await putAside();
      const before = serverStarts().length;
      await setPath(file);
      const server = await waitForServer(before);
      await waitForFinding(document.uri);
      process.kill(server.pid, 'SIGKILL');
      await waitFor(() => log().includes('The server will not be restarted'), 'the last restart');
      await waitFor(() => processes().length === 0, 'the end of the restarted servers');
      await open('main.go');
    });

    test('of a server that crashes for good is told without the only folder', async () => {
      await putAside();
      let before = serverStarts().length;
      await setPath(install(path.join(files.dir, 'crashing', 'golyze')));
      // The client restarts it four times, and gives up at the fifth crash.
      for (let crashes = 1; crashes <= 5; crashes++) {
        const server = await waitForServer(before);
        await waitForFinding(document.uri);
        before = serverStarts().length;
        process.kill(server.pid, 'SIGKILL');
      }
      await waitFor(() => messages.length > 0, 'a message');
      assert.deepEqual(messages, [
        'The golyze server crashed 5 times in the last 3 minutes. The server will not be restarted. See the output for more information.',
      ]);
      await open('main.go');
    });

    test('of a server whose restarts fail is told once, without the only folder', async () => {
      const golyze = install(path.join(files.dir, 'ending', 'golyze'));
      const flag = path.join(files.dir, 'ending', 'started');
      const file = pretend('restarts', `{ [ ! -e '${flag}' ] || exit 1; touch '${flag}'; exec '${golyze}' lsp; }`);
      await putAside();
      const before = serverStarts().length;
      await setPath(file);
      const server = await waitForServer(before);
      await waitForFinding(document.uri);
      const since = log().length;
      process.kill(server.pid, 'SIGKILL');
      const crashed =
        'The golyze server crashed 5 times in the last 3 minutes. The server will not be restarted. See the output for more information.';
      await waitFor(() => messages.includes(crashed), crashed);
      await sleep(2000);
      assert.deepEqual(messages, [crashed]);
      // What the client library says about a failed restart, which only the log has.
      const added = log().slice(since);
      assert.ok(added.includes("golyze client: couldn't create connection to server."), added);
      assert.ok(added.includes('Restarting server failed'), added);
      await open('main.go');
    });

    test('of a server that never answers does not hold up the next one', async () => {
      await setPath(pretend('hangs', 'exec sleep 1000'));
      await sleep(1000);
      const binary = install(path.join(files.dir, 'next', 'golyze'));
      await replaced(() => setPath(binary), binary);
    });

    suite('a program that leaves a process in the background', () => {
      const pids = path.join(files.dir, 'background');
      // It keeps the output of the program open. The subshell ends first, so it
      // does not count among the processes of golyze.
      const background = `(sleep 600 & echo $! >>'${pids}')`;

      /** Writes a program that runs script. */
      function program(name: string, script: string): string {
        const file = path.join(files.dir, name, 'golyze');
        mkdirSync(path.dirname(file));
        writeFileSync(file, `#!/bin/sh\n${script}\n`);
        chmodSync(file, 0o755);
        return file;
      }

      suiteTeardown(() => {
        for (const pid of readFileSync(pids, 'utf8').trim().split('\n').map(Number)) {
          if (isRunning(pid)) {
            process.kill(pid);
          }
        }
      });

      test('can be left for another one, and restarted', async () => {
        const golyze = install(path.join(files.dir, 'wrapped', 'golyze'));
        await replaced(() => setPath(program('wrapper', `${background}\nexec '${golyze}' "$@"`)), golyze);
        await replaced(() => setPath(golyze), golyze);
        await replaced(() => vscode.commands.executeCommand('golyze.restartServer'), golyze);
      });

      for (const [title, name, script] of [
        ['does not hold up the next one while it is checked', 'checked', `${background}; exec sleep 1000`],
        [
          'does not hold up the next one while it starts',
          'starting',
          `[ "$2" ] || { ${background}; exec sleep 1000; }`,
        ],
      ]) {
        test(title, async () => {
          await setPath(program(name, script));
          await sleep(2000);
          const binary = install(path.join(files.dir, `after-${name}`, 'golyze'));
          await replaced(() => setPath(binary), binary);
        });
      }

      test('is told when it ends before the server is ready', async () => {
        const file = program('gone', `[ "$2" ] || { ${background}; exit 3; }`);
        await setPath(file);
        await waitFor(() => messages.length > 0, 'a message');
        await sleep(1000);
        assert.deepEqual(messages, [`${file} lsp did not start.`]);
      });
    });

    test('that is removed leaves the one on the PATH', async () => {
      await replaced(() => setPath(undefined), onPath);
    });
  });

  test('a file outside the folder is not checked', async () => {
    const outside = path.join(files.dir, 'outside');
    cpSync(folder().uri.fsPath, outside, { recursive: true });
    const other = await vscode.workspace.openTextDocument(path.join(outside, 'main.go'));
    await vscode.window.showTextDocument(other);
    await sleep(2000);
    assert.deepEqual(findings(other.uri), []);
    assert.deepEqual(messages, []);
  });

  test('the log has the binary that was started, and what the server says', async () => {
    await waitFor(() => log().includes(`golyze checked ${folder().uri.fsPath}`), 'the log of a check');
    assert.ok(log().includes(`Starting ${onPath} lsp in ${folder().uri.fsPath}`), log());
  });
});
