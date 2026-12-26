import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { golyze, open, waitFor } from '../extension';

suite('activation', () => {
  test('the extension is named golyze', () => {
    assert.equal((golyze().packageJSON as { displayName: string }).displayName, 'golyze');
  });

  test('a file of another language does not activate it', async () => {
    assert.equal(golyze().isActive, false);
    await open('notes.txt');
    await sleep(2000);
    assert.equal(golyze().isActive, false);
  });

  test('a Go file activates it', async () => {
    const document = await open('main.go');
    assert.equal(document.languageId, 'go');
    await waitFor(() => golyze().isActive, 'the activation of golyze');
    // isActive is also true after a failed activation, which activate() reports.
    await golyze().activate();
  });
});
