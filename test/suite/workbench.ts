import assert from 'node:assert/strict';
import WebSocket from 'ws';

/**
 * Runs JavaScript in the page of the window, for what VS Code offers to a user
 * but not to an extension.
 */
export async function inWorkbench(expression: string): Promise<unknown> {
  const response = await fetch(`http://127.0.0.1:${process.env.GOLYZE_TEST_DEBUG_PORT}/json`);
  const targets = (await response.json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const page = targets.find((target) => target.type === 'page' && target.url.includes('workbench'));
  assert.ok(page, `no window in ${JSON.stringify(targets)}`);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      socket.on('error', reject);
      socket.on('open', () => {
        socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
      });
      socket.on('message', (data: Buffer) => {
        const answer = JSON.parse(data.toString()) as { id?: number; result?: { result: { value?: unknown } } };
        if (answer.id === 1) {
          resolve(answer.result?.result.value);
        }
      });
    });
  } finally {
    socket.close();
  }
}
