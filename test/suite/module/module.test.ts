import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { findings, folder } from '../golyze';
import { answerNext, messages, record } from '../messages';

suite('a folder below go.mod', () => {
  test('is told once, with a button that opens the root of the module', async () => {
    const commands: unknown[][] = [];
    const execute = vscode.commands.executeCommand;
    // The command would replace the window that the tests run in.
    Object.assign(vscode.commands, {
      executeCommand: (command: string, ...args: unknown[]) =>
        command === 'vscode.openFolder' ? commands.push([command, ...args]) : execute(command, ...args),
    });
    record();
    answerNext('Open Module Root');

    const document = await open('greet.go');
    await waitFor(() => messages.length > 0, 'a message');
    writeFileSync(path.join(folder().uri.fsPath, 'other.go'), 'package greet\n');
    await open('other.go');
    await sleep(3000);

    const root = path.dirname(folder().uri.fsPath);
    assert.deepEqual(messages, [
      `golyze needs the root of the module, ${root}, and does not check the files that belong to it in ${folder().uri.fsPath}.`,
    ]);
    assert.deepEqual(
      commands.map(([command, uri]) => [command, (uri as vscode.Uri).fsPath]),
      [['vscode.openFolder', root]],
    );
    assert.deepEqual(findings(document.uri), []);
  });
});
