import assert from 'node:assert/strict';
import path from 'node:path';
import { open } from '../extension';
import { files, folder, install, onPath, serverStarts, setPath, waitForFinding, waitForServer } from '../golyze';

suite('findings', () => {
  test('of the golyze on the PATH', async () => {
    const document = await open('main.go');
    await waitForFinding(document.uri);
    const server = await waitForServer(0);
    assert.equal(server.file, onPath);
    assert.equal(server.cwd, folder().uri.fsPath);
  });

  test('of the golyze that golyze.path names', async () => {
    const binary = install(path.join(files.dir, 'named', 'golyze'));
    const before = serverStarts().length;
    await setPath(binary);
    const server = await waitForServer(before);
    assert.equal(server.file, binary);
    await waitForFinding((await open('main.go')).uri);
    await setPath(undefined);
  });
});
