import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { golyze, open, waitFor } from '../extension';
import { log, starts, waitForServer } from '../golyze';

suite('activation', () => {
  test('the extension is named golyze', () => {
    assert.equal((golyze().packageJSON as { displayName: string }).displayName, 'golyze');
  });

  // test/suite/unusable checks that no message is shown either.
  test('a window without a Go file starts no process and logs nothing', async () => {
    await waitFor(() => golyze().isActive, 'the activation of golyze');
    // isActive is also true after a failed activation, which activate() reports.
    await golyze().activate();
    await open('notes.txt');
    await sleep(2000);
    assert.deepEqual(starts(), []);
    assert.equal(log(), '');
  });

  test('a Go file starts the server', async () => {
    const document = await open('main.go');
    assert.equal(document.languageId, 'go');
    await waitForServer(0);
  });
});
