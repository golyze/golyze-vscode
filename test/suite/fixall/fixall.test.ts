// In a window of its own, with the setting in place from the start: changing it
// in a window opens a settings file, which starts other extensions, and VS Code
// drops the fixes of a save during which a code action provider is registered.
import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { golyzeRun, replace, waitForParity } from '../compare';
import { open } from '../extension';
import { files, folder } from '../golyze';

suite('fixes on save', () => {
  test('a save with source.fixAll.golyze applies the safe fixes', async () => {
    const document = await open('main.go');
    await waitForParity();
    await replace(document, 'type point', '// A point.\ntype point');

    // golyze run --fix on a copy says what the save has to leave.
    const copy = path.join(files.dir, 'fixed');
    cpSync(folder().uri.fsPath, copy, { recursive: true });
    writeFileSync(path.join(copy, 'main.go'), document.getText());
    golyzeRun(copy, '--fix');
    const fixed = readFileSync(path.join(copy, 'main.go'), 'utf8');
    assert.ok(fixed.includes('slices.Sort(names)') && fixed.includes('message = message'), fixed);

    assert.ok(await document.save());
    assert.equal(document.getText(), fixed);
    assert.equal(readFileSync(document.uri.fsPath, 'utf8'), fixed);
    await waitForParity();
  });
});
