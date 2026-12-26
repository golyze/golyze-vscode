import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { onPath, starts, waitForFinding, waitForServer } from '../golyze';
import { inWorkbench } from '../workbench';

suite('Restricted Mode', () => {
  test('starts no process', async () => {
    assert.equal(vscode.workspace.isTrusted, false);
    await open('main.go');
    await sleep(5000);
    assert.deepEqual(starts(), []);
  });

  test('ends with a server when the user trusts the workspace, without a reload', async () => {
    await vscode.commands.executeCommand('workbench.trust.manage');
    const click = `(() => {
      const buttons = [...document.querySelectorAll('.workspace-trust-editor .monaco-button')];
      const trust = buttons.find((button) => button.textContent.trim() === 'Trust');
      trust?.click();
      return Boolean(trust);
    })()`;
    let clicked = false;
    await waitFor(async () => (clicked ||= Boolean(await inWorkbench(click))), 'the button that trusts the workspace');
    await waitFor(() => vscode.workspace.isTrusted, 'the trust');
    assert.equal((await waitForServer(0)).file, onPath);
    await waitForFinding((await open('main.go')).uri);
  });
});
