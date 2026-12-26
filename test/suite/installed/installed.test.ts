import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { golyze } from '../extension';

suite('installed', () => {
  test('the extension is the one installed from the .vsix file', () => {
    const extensionsDir = process.env.GOLYZE_TEST_EXTENSIONS_DIR;
    assert.ok(extensionsDir);
    assert.equal(
      path.dirname(realpathSync(golyze().extensionPath)),
      realpathSync(extensionsDir),
    );
  });
});
