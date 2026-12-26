import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, install, isRunning, log, serverStarts, waitForFinding, waitForServer } from '../golyze';
import { answerNext, messages, record } from '../messages';

const root = path.join(files.dir, 'ws');
const home = path.join(files.dir, 'home');
const one = path.join(home, 'p1', 'api');
const two = path.join(home, 'p2', 'api');
const missing = path.join(files.dir, 'nowhere', 'golyze');

function add(...dirs: string[]): void {
  const count = vscode.workspace.workspaceFolders?.length ?? 0;
  assert.ok(vscode.workspace.updateWorkspaceFolders(count, 0, ...dirs.map((dir) => ({ uri: vscode.Uri.file(dir) }))));
}

/** Removes the folders from an index on. */
async function removeFrom(index: number): Promise<void> {
  const removed = new Promise((resolve) => vscode.workspace.onDidChangeWorkspaceFolders(resolve));
  const count = (vscode.workspace.workspaceFolders?.length ?? 0) - index;
  assert.ok(vscode.workspace.updateWorkspaceFolders(index, count));
  await removed;
}

/** Checks for the messages, and forgets them. */
async function told(...expected: string[]): Promise<void> {
  await waitFor(() => messages.length >= expected.length, 'a message');
  assert.deepEqual(messages.splice(0), expected);
}

function running(): string[] {
  return serverStarts()
    .filter((start) => isRunning(start.pid))
    .map((start) => start.cwd)
    .sort();
}

async function waitForServers(...expected: string[]): Promise<void> {
  const wanted = JSON.stringify(expected.sort());
  await waitFor(() => JSON.stringify(running()) === wanted, `the servers ${wanted}`);
}

suite('folders with the same name', () => {
  const first = path.join(root, 'first');
  const second = path.join(root, 'second');

  suiteSetup(async () => {
    // The extension runs in this process, so it writes ~ for this directory.
    process.env.HOME = home;
    for (const dir of [one, two]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'go.mod'), 'module example.com/api\n\ngo 1.24\n');
    }
    record();
    // The settings of the folder name it.
    install(path.join(second, 'bin', 'golyze'));
    await open(path.join(first, 'main.go'));
    await waitForServers(first, second);
  });

  test('are each asked about by their path', async () => {
    add(one);
    await told('golyze can run code of ~/p1/api, such as its Go rules. Start it there?');
    add(two);
    await told('golyze can run code of ~/p2/api, such as its Go rules. Start it there?');
    answerNext('Start');
    await vscode.commands.executeCommand('golyze.restartServer');
    await told('golyze can run code of ~/p1/api, ~/p2/api, such as their Go rules. Start it there?');
    await waitForServers(first, second, one, two);
  });

  test('are told apart when golyze does not start there', async () => {
    for (const dir of [one, two]) {
      await vscode.workspace
        .getConfiguration('golyze', vscode.Uri.file(dir))
        .update('path', missing, vscode.ConfigurationTarget.WorkspaceFolder);
    }
    const problem =
      `golyze.path cannot be used. Value: "${missing}". Path: ${missing}. Reason: there is no such file. ` +
      'It has to be an absolute path, or become one after ~/ at the start, ${userHome} and ${workspaceFolder} are replaced.';
    // Each change has a start of its own, so either folder can be the first.
    await waitFor(() => messages.length >= 2, 'the messages');
    assert.deepEqual(messages.splice(0).sort(), [
      `golyze did not start in ~/p1/api: ${problem}`,
      `golyze did not start in ~/p2/api: ${problem}`,
    ]);
    await waitForServers(first, second);
  });
});

suite('many folders added at once', () => {
  // Four of these fit into the 1000 characters that VS Code shows of a message.
  const many = ['a', 'b', 'c', 'd', 'e'].map((letter) => path.join(home, letter.repeat(200)));

  function question(...dirs: string[]): string {
    const paths = dirs.map((dir) => `~${dir.slice(home.length)}`).join(', ');
    return `golyze can run code of ${paths}, such as ${dirs.length > 1 ? 'their' : 'its'} Go rules. Start it there?`;
  }

  /** Checks for the messages, and that no other follows when it would be its turn. */
  async function toldOnly(...expected: string[]): Promise<void> {
    await waitFor(() => messages.length >= expected.length, 'a message');
    await sleep(2000);
    await told(...expected);
  }

  suiteSetup(() => many.forEach((dir) => mkdirSync(dir, { recursive: true })));

  // Leaves the two folders of the fixture.
  setup(() => removeFrom(2));

  test('are asked about in questions that VS Code shows in full', async () => {
    // They do not exist, so that the log tells of a start and no golyze runs.
    const absent = many.map((dir) => `${dir}-absent`);
    const started = () => absent.filter((dir) => log().includes(`No server in ${dir}: `));
    answerNext('Start');
    add(...absent);
    await told(question(...absent.slice(0, 4)), question(absent[4]));
    await waitFor(() => started().length >= 4, 'the starts');
    // The fifth still waits for an answer.
    await vscode.commands.executeCommand('golyze.restartServer');
    await told(question(absent[4]));
    assert.deepEqual(started(), absent.slice(0, 4));
  });

  test('are asked about in questions as long as the text that VS Code gets', async () => {
    // Without the characters that keep the paths from being links, one question about all has 1000.
    const links = ['a', 'b', 'c', 'd'].map((letter) => path.join(home, `[${letter}](file:b)`));
    [0, 1, 2].forEach((index) => (links[index] += 'x'.repeat(220)));
    links[3] += 'x'.repeat(1000 - question(...links).length);
    links.forEach((dir) => mkdirSync(dir, { recursive: true }));
    assert.equal(question(...links).length, 1000);
    add(...links);
    await told(
      question(...links.slice(0, 3)).replaceAll('](', ']\u200b('),
      question(links[3]).replaceAll('](', ']\u200b('),
    );
  });

  test('are asked about alone when the path is too long for a question', async () => {
    const long = path.join(home, ...Array<string>(5).fill('f'.repeat(190)));
    const [before, after] = [path.join(home, 'g'), path.join(home, 'h')];
    add(before, long, after);
    await told(question(before), question(long), question(after));
  });

  test('are not asked about when they were removed before their question', async () => {
    add(...many);
    await told(question(...many.slice(0, 4)));
    await removeFrom(6);
    await toldOnly();
  });

  test('are asked about once when they were removed and added again before their question', async () => {
    const before = running();
    add(...many);
    await told(question(...many.slice(0, 4)));
    await removeFrom(6);
    answerNext('Start');
    add(many[4]);
    await toldOnly(question(many[4]));
    await waitForServers(...before, many[4]);
  });

  test('are asked about once more by a restart before the last question', async () => {
    add(...many);
    await told(question(...many.slice(0, 4)));
    await vscode.commands.executeCommand('golyze.restartServer');
    await toldOnly(question(...many.slice(0, 4)), question(many[4]));
  });
});

suite('a folder whose path has the form of a link', () => {
  // VS Code would show "a", with a link to file:b.
  const module = path.join(home, '[a](file:b)');
  const part = path.join(module, 'part');
  const shown = '[a]\u200b(file:b)';

  /** Opens the folder, and lets golyze start there. */
  async function start(): Promise<void> {
    answerNext('Start');
    add(module);
    await told(`golyze can run code of ~/${shown}, such as its Go rules. Start it there?`);
  }

  function setPath(value: string): Thenable<void> {
    return vscode.workspace
      .getConfiguration('golyze', vscode.Uri.file(module))
      .update('path', value, vscode.ConfigurationTarget.WorkspaceFolder);
  }

  suiteSetup(() => {
    mkdirSync(part, { recursive: true });
    writeFileSync(path.join(module, 'go.mod'), 'module example.com/a\n\ngo 1.24\n');
    copyFileSync(path.join(root, 'first', 'golyze.yaml'), path.join(module, 'golyze.yaml'));
    writeFileSync(path.join(part, 'part.go'), 'package part\n');
  });

  setup(async () => {
    await removeFrom(2);
    rmSync(path.join(module, '.vscode'), { recursive: true, force: true });
  });

  test('is asked about by its whole path', async () => {
    add(module);
    await told(`golyze can run code of ~/${shown}, such as its Go rules. Start it there?`);
  });

  test('is named in full when golyze does not start there', async () => {
    await start();
    await setPath(missing);
    await waitFor(() => messages.length > 0, 'a message');
    const [message] = messages.splice(0);
    assert.ok(message.startsWith(`golyze did not start in ${shown}: `), message);
  });

  test('is named in full when its golyze ends before the server is ready', async () => {
    const file = path.join(files.dir, 'ends');
    writeFileSync(file, '#!/bin/sh\n[ "$2" ] || exit 3\n', { mode: 0o755 });
    await start();
    await setPath(file);
    await told(`${file} lsp did not start in ${shown}.`);
  });

  test('is named in full when its golyze crashes for good', async () => {
    copyFileSync(path.join(root, 'first', 'main.go'), path.join(module, 'main.go'));
    let before = serverStarts().length;
    await start();
    const { uri } = await open(path.join(module, 'main.go'));
    // A server that dies while VS Code asks it for code actions is not restarted.
    await open(path.join(root, 'first', 'main.go'));
    // The client restarts it four times, and gives up at the fifth crash.
    for (let crashes = 1; crashes <= 5; crashes++) {
      const { pid } = await waitForServer(before);
      await waitForFinding(uri);
      before = serverStarts().length;
      process.kill(pid, 'SIGKILL');
    }
    await waitFor(() => messages.length > 0, 'a message');
    const [message] = messages.splice(0);
    assert.ok(message.startsWith(`The golyze server in ${shown} crashed 5 times `), message);
  });

  test('is named in full when its golyze cannot be started again', async () => {
    const binary = install(path.join(module, 'bin', 'golyze'));
    await start();
    await setPath(binary);
    await waitFor(() => log().includes(`${binary} is golyze`), 'the server');
    rmSync(binary);
    process.kill(serverStarts().at(-1)!.pid, 'SIGKILL');
    await waitFor(() => messages.length > 0, 'a message');
    await sleep(1000);
    for (const message of messages.splice(0)) {
      assert.ok(message.includes(shown) && !message.includes(']('), message);
    }
    assert.ok(log().includes(`spawn ${binary} ENOENT`), log());
  });

  test('is named in full as the root of a module', async () => {
    answerNext('Start');
    add(part);
    await told(`golyze can run code of ~/${shown}/part, such as its Go rules. Start it there?`);
    await open(path.join(part, 'part.go'));
    await told(
      `golyze needs the root of the module, ${path.join(home, shown)}, and does not check the files that belong to it in ${path.join(home, shown, 'part')}.`,
    );
  });
});
