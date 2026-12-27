import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, findings, install, waitForFinding } from '../golyze';
import { answerNext, messages, record } from '../messages';

const root = path.join(files.dir, 'ws');
const first = path.join(root, 'first');
const second = path.join(root, 'second');
const third = path.join(root, 'third');

suite('a link in a folder that leads out of it', () => {
  const commands: unknown[][] = [];

  suiteSetup(() => {
    const execute = vscode.commands.executeCommand;
    // The command would open another window.
    Object.assign(vscode.commands, {
      executeCommand: (command: string, ...args: unknown[]) =>
        command === 'vscode.openFolder' ? commands.push([command, ...args]) : execute(command, ...args),
    });
    record();
    install(path.join(second, 'bin', 'golyze'));
  });

  teardown(() => {
    messages.length = 0;
  });

  test('to a module elsewhere is told once, with a button that opens the module in a new window', async () => {
    const link = path.join(first, 'lib');
    symlinkSync('../third', link);
    mkdirSync(path.join(third, 'sub'));
    writeFileSync(path.join(third, 'sub', 'sub.go'), 'package sub\n');
    answerNext('Open Module Root');

    await waitForFinding((await open(path.join(first, 'main.go'))).uri);
    assert.deepEqual(messages, []);
    const { uri } = await open(path.join(link, 'main.go'));
    await waitFor(() => messages.length > 0, 'a message');
    await open(path.join(link, 'sub', 'sub.go'));
    await sleep(3000);

    assert.deepEqual(messages, [
      `golyze does not check the module ${third} through the link ${link}, which leads out of the folder. Open the root of the module to check it.`,
    ]);
    assert.deepEqual(
      commands.map(([command, dir, options]) => [command, (dir as vscode.Uri).fsPath, options]),
      [['vscode.openFolder', third, { forceNewWindow: true }]],
    );
    assert.deepEqual(findings(uri), []);
  });

  test('to a part of a module is told once a .golyze.yaml applies to an open file', async () => {
    const lib = path.join(files.dir, 'lib');
    const link = path.join(first, 'linkedpart');
    mkdirSync(path.join(lib, 'part'), { recursive: true });
    writeFileSync(path.join(lib, 'go.mod'), 'module example.com/lib\n\ngo 1.24\n');
    writeFileSync(path.join(lib, 'part', 'part.go'), 'package part\n');
    symlinkSync(path.join(lib, 'part'), link);
    const document = await open(path.join(link, 'part.go'));
    await sleep(3000);
    assert.deepEqual(messages, []);

    copyFileSync(path.join(first, '.golyze.yaml'), path.join(lib, '.golyze.yaml'));
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(1, 0), '\n// Empty.\n');
    assert.ok(await vscode.workspace.applyEdit(edit));
    assert.ok(await document.save());
    await waitFor(() => messages.length > 0, 'a message');
    await sleep(1000);
    assert.deepEqual(messages, [
      `golyze does not check the module ${lib} through the link ${link}, which leads out of the folder. Open the root of the module to check it.`,
    ]);
  });

  test('to the module around the one of the folder is told as any other link', async () => {
    const link = path.join(first, 'shared');
    mkdirSync(path.join(root, 'shared'));
    writeFileSync(path.join(root, 'go.mod'), 'module example.com/outer\n\ngo 1.24\n');
    copyFileSync(path.join(first, '.golyze.yaml'), path.join(root, '.golyze.yaml'));
    writeFileSync(path.join(root, 'shared', 'shared.go'), 'package shared\n');
    symlinkSync('../shared', link);
    await open(path.join(link, 'shared.go'));
    await waitFor(() => messages.length > 0, 'a message');
    await sleep(1000);
    assert.deepEqual(messages, [
      `golyze does not check the module ${root} through the link ${link}, which leads out of the folder. Open the root of the module to check it.`,
    ]);
  });

  test('to a module in another open folder is told with that folder', async () => {
    const link = path.join(first, 'other');
    symlinkSync('../second', link);
    await open(path.join(link, 'main.go'));
    await waitFor(() => messages.length > 0, 'a message');
    await sleep(1000);
    assert.deepEqual(messages, [
      `Open its files from the folder ${second}, which is open too. golyze does not check the module ${second} through the link ${link}, which leads out of the folder.`,
    ]);
    await waitForFinding((await open(path.join(second, 'main.go'))).uri);
  });

  test('to a file elsewhere says nothing, since golyze checks it', async () => {
    const file = path.join(root, 'work', 'part.go');
    writeFileSync(path.join(root, 'work', 'go.mod'), 'module example.com/work\n\ngo 1.24\n');
    writeFileSync(file, 'package part\n\nfunc Assign(name string) {\n\tname = name\n}\n');
    const link = path.join(first, 'part', 'linked.go');
    symlinkSync(file, link);
    await waitForFinding((await open(link)).uri);
    await sleep(1000);
    assert.deepEqual(messages, []);
    rmSync(link);
  });

  // The last one: on macOS, VS Code can miss changes of files once a link is open
  // as a folder.
  test('says nothing once it is open as a folder, since golyze checks the module', async () => {
    const link = path.join(first, 'lib');
    answerNext('Start');
    assert.ok(vscode.workspace.updateWorkspaceFolders(2, 0, { uri: vscode.Uri.file(link) }));
    await waitFor(() => messages.length > 0, 'the question about the folder');
    await waitForFinding((await open(path.join(link, 'main.go'))).uri);
    await sleep(1000);
    assert.deepEqual(messages, [`golyze can run code of "${link}", such as its Go rules. Start it there?`]);
  });
});
