import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { golyze, open, waitFor } from '../extension';
import { files, findings, install, isRunning, onPath, serverStarts, starts, waitForFinding } from '../golyze';
import { answerNext, messages, record } from '../messages';

const root = path.join(files.dir, 'ws');
const first = path.join(root, 'first');
const second = path.join(root, 'second');
const third = path.join(root, 'third');
const part = path.join(first, 'part');
const nested = path.join(first, 'nested');
const app = path.join(root, 'work', 'app');
const lib = path.join(root, 'work', 'lib');

/** The servers that run, as the folder and the binary of each. */
function running(): string[][] {
  return serverStarts()
    .filter((start) => isRunning(start.pid))
    .map((start) => [start.cwd, start.file])
    .sort();
}

function pidOf(folder: string): number | undefined {
  return serverStarts()
    .filter((start) => start.cwd === folder && isRunning(start.pid))
    .at(-1)?.pid;
}

async function waitForServers(...expected: string[][]): Promise<void> {
  const wanted = JSON.stringify(expected.sort());
  await waitFor(() => JSON.stringify(running()) === wanted, `the servers ${wanted}`).catch((error: unknown) => {
    throw new Error(`these run: ${JSON.stringify(running())}`, { cause: error });
  });
}

/** Adds folders at the end: another first folder would restart the extensions. */
function add(...folders: string[]): void {
  const count = vscode.workspace.workspaceFolders?.length ?? 0;
  assert.ok(
    vscode.workspace.updateWorkspaceFolders(count, 0, ...folders.map((dir) => ({ uri: vscode.Uri.file(dir) }))),
  );
}

function remove(folder: string): void {
  const index = vscode.workspace.workspaceFolders?.findIndex(({ uri }) => uri.fsPath === folder) ?? -1;
  assert.ok(index > 0 && vscode.workspace.updateWorkspaceFolders(index, 1));
}

/** Changes a file in its editor and saves it, which starts a check. */
async function save(file: string, change: (text: string) => string): Promise<void> {
  const document = await open(file);
  const edit = new vscode.WorkspaceEdit();
  const all = new vscode.Range(0, 0, document.lineCount, 0);
  edit.replace(document.uri, all, change(document.getText()));
  assert.ok(await vscode.workspace.applyEdit(edit));
  assert.ok(await document.save());
}

/** Checks that a finding is shown once, also after the other servers had time for one. */
async function shownOnce(file: string): Promise<void> {
  const { uri } = await open(file);
  await waitForFinding(uri);
  await sleep(2000);
  await waitForFinding(uri);
  await save(file, (text) => `${text}\n`);
  await sleep(2000);
  await waitForFinding(uri);
}

suite('several folders', function () {
  // Some tests wait for many checks, one after the other.
  this.timeout(180_000);

  suiteSetup(() => {
    record();
    install(path.join(second, 'bin', 'golyze'));
    install(path.join(nested, 'bin', 'golyze'));
  });

  teardown(() => {
    assert.deepEqual(messages, []);
  });

  const question = `golyze can run code of "${third}", such as its Go rules. Start it there?`;

  /** Checks for the messages, and forgets them. */
  async function told(...expected: string[]): Promise<void> {
    await waitFor(() => messages.length >= expected.length, 'a message');
    assert.deepEqual(messages.splice(0), expected);
  }

  test('one that is added before a Go file is open starts nothing with the first one', async () => {
    await waitFor(() => golyze().isActive, 'the activation of golyze');
    add(third);
    await sleep(2000);
    assert.deepEqual(messages, []);
    assert.deepEqual(starts(), []);
    await open(path.join(first, 'main.go'));
    await told(question);
    await waitForServers([first, onPath], [second, path.join(second, 'bin', 'golyze')]);
    await sleep(1000);
    assert.deepEqual(
      starts().filter(({ cwd }) => cwd === third),
      [],
    );
    remove(third);
  });

  test('each have a server with the binary of the folder', async () => {
    await open(path.join(first, 'main.go'));
    await waitForServers([first, onPath], [second, path.join(second, 'bin', 'golyze')]);
    await shownOnce(path.join(first, 'main.go'));
    await shownOnce(path.join(second, 'main.go'));
    assert.equal(serverStarts().length, 2);
  });

  test('one that is added starts nothing before the user agrees, and is asked about again', async () => {
    const before = [pidOf(first), pidOf(second)];
    let click = () => {};
    answerNext('Start', new Promise((resolve) => (click = resolve)));
    add(third);
    await told(question);
    await open(path.join(third, 'main.go'));
    await sleep(2000);
    remove(third);
    await waitFor(() => vscode.workspace.workspaceFolders?.length === 2, 'the end of the folder');
    click();
    await sleep(1000);

    // This time the question is dismissed.
    add(third);
    await told(question);
    await sleep(2000);
    assert.deepEqual(
      starts().filter(({ cwd }) => cwd === third),
      [],
    );
    assert.deepEqual([pidOf(first), pidOf(second)], before);
  });

  test('one that is added gets a server, and its findings go with it', async () => {
    answerNext('Start');
    await vscode.commands.executeCommand('golyze.restartServer');
    await told(question);
    await waitForServers([first, onPath], [second, path.join(second, 'bin', 'golyze')], [third, onPath]);
    const file = path.join(third, 'main.go');
    await shownOnce(file);
    const before = [pidOf(first), pidOf(second)];
    remove(third);
    await waitForServers([first, onPath], [second, path.join(second, 'bin', 'golyze')]);
    assert.deepEqual(findings(vscode.Uri.file(file)), []);
    assert.deepEqual([pidOf(first), pidOf(second)], before);
  });

  test('a nested one that is a part of the outer module leaves its files to the outer one', async () => {
    const before = [pidOf(first), pidOf(second)];
    const file = path.join(part, 'part.go');
    await shownOnce(file);
    add(part);
    await waitForServers([first, onPath], [part, onPath], [second, path.join(second, 'bin', 'golyze')]);
    await shownOnce(file);
    assert.deepEqual([pidOf(first), pidOf(second)], before);
  });

  test('a nested one gets its files once it is a module of its own', async () => {
    const [outer, other] = [pidOf(first), pidOf(second)];
    const mod = vscode.Uri.file(path.join(part, 'go.mod'));
    await vscode.workspace.fs.writeFile(mod, Buffer.from('module example.com/part\n\ngo 1.24\n'));
    await waitFor(() => pidOf(first) !== undefined && pidOf(first) !== outer, 'a new server of the outer folder');
    await shownOnce(path.join(part, 'part.go'));
    assert.equal(pidOf(second), other);
    remove(part);
  });

  test('a nested one that is a module takes it from the outer one, and gives it back', async () => {
    const file = path.join(nested, 'nested.go');
    await waitForServers([first, onPath], [second, path.join(second, 'bin', 'golyze')]);
    await shownOnce(file);
    const [outer, other] = [pidOf(first), pidOf(second)];
    add(nested);
    await waitForServers(
      [first, onPath],
      [nested, path.join(nested, 'bin', 'golyze')],
      [second, path.join(second, 'bin', 'golyze')],
    );
    await waitFor(() => pidOf(first) !== undefined && pidOf(first) !== outer, 'a new server of the outer folder');
    await shownOnce(file);
    assert.equal(pidOf(second), other);

    // Then all of them start at once.
    await vscode.commands.executeCommand('golyze.restartServer');
    assert.equal(running().length, 3);
    assert.notEqual(pidOf(second), other);
    await shownOnce(file);

    remove(nested);
    await waitForServers([first, onPath], [second, path.join(second, 'bin', 'golyze')]);
    await shownOnce(file);
  });

  test('a save in a module of a go.work updates the findings in another one', async () => {
    answerNext('Start');
    add(app, lib);
    await told(`golyze can run code of "${app}", "${lib}", such as their Go rules. Start it there?`);
    const main = await open(path.join(app, 'main.go'));
    const library = path.join(lib, 'lib.go');
    await open(library);
    await waitFor(() => pidOf(app) !== undefined && pidOf(lib) !== undefined, 'the servers');
    await sleep(3000);
    assert.deepEqual(findings(main.uri), []);
    const original = readFileSync(library, 'utf8');
    await save(library, (text) => text.replace('Println(format, args)', 'Printf(format, args...)'));
    await waitFor(() => findings(main.uri).length > 0, 'a finding in the other module');
    assert.deepEqual(
      findings(main.uri).map(({ code }) => code),
      ['govet/printf'],
    );
    writeFileSync(library, original);
    await waitFor(() => findings(main.uri).length === 0, 'the end of the finding');
  });
});
