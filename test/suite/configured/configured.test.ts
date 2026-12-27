import assert from 'node:assert/strict';
import { renameSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { folder, serverStarts } from '../golyze';
import { messages, record } from '../messages';

suite('a folder below go.mod that has no .golyze.yaml at first', () => {
  test('is told once a .golyze.yaml applies to an open file', async () => {
    const dir = folder().uri.fsPath;
    const root = path.dirname(dir);
    const removed = path.join(root, '.golyze.yaml.removed');
    renameSync(path.join(root, '.golyze.yaml'), removed);
    record();

    const document = await open('greet.go');
    await waitFor(() => serverStarts().length > 0, 'a server');
    await sleep(3000);
    assert.deepEqual(messages, []);

    renameSync(removed, path.join(dir, '.golyze.yaml'));
    const save = async () => {
      const edit = new vscode.WorkspaceEdit();
      edit.insert(document.uri, new vscode.Position(document.lineCount, 0), '\n');
      assert.ok(await vscode.workspace.applyEdit(edit));
      assert.ok(await document.save());
    };
    await save();
    await waitFor(() => messages.length > 0, 'a message');
    await save();
    await sleep(3000);
    assert.deepEqual(messages, [
      `golyze needs the root of the module, ${root}, and does not check the files that belong to it in ${dir}.`,
    ]);
  });
});
