import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, install, isRunning, serverStarts } from '../golyze';
import { answerNext, messages, record } from '../messages';

const root = path.join(files.dir, 'ws');
const home = path.join(files.dir, 'home');
const one = path.join(home, 'p1', 'api');
const two = path.join(home, 'p2', 'api');
const missing = path.join(files.dir, 'nowhere', 'golyze');

function add(dir: string): void {
  const count = vscode.workspace.workspaceFolders?.length ?? 0;
  assert.ok(vscode.workspace.updateWorkspaceFolders(count, 0, { uri: vscode.Uri.file(dir) }));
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
