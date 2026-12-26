// VS Code drops the fixes of a save during which a code action provider is
// registered, by itself or an extension. So this has a window of its own with the
// setting in place, since changing it opens a settings file, which starts
// extensions, and saves only once the window has started.
import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { golyzeRun, replace, waitForParity } from '../compare';
import { open } from '../extension';
import { files, folder } from '../golyze';

suite('fixes on save', () => {
  // VS Code registers providers of its own some seconds after a window opens,
  // and tells an extension nothing about it.
  suiteSetup(() => sleep(10_000));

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
