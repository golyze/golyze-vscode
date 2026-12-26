import { open } from '../extension';
import { waitForFinding, waitForServer } from '../golyze';

suite('closing', () => {
  // VS Code closes the window when the tests end, and test/runTests.ts then
  // looks for the server.
  test('leaves a server that hangs', async () => {
    const document = await open('main.go');
    const server = await waitForServer(0);
    await waitForFinding(document.uri);
    process.kill(server.pid, 'SIGSTOP');
  });
});
