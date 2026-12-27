import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { holds, isRunning, Sandbox } from '../sandbox';
import type { Window } from '../window';

suite('the server of a folder', () => {
  let box: Sandbox;

  setup(() => {
    box = new Sandbox();
  });

  teardown(() => box.end());

  function texts(window: Window): string[] {
    return window.messages.map(({ text }) => text);
  }

  /** Opens a window whose second folder has another golyze, and a file in that folder. */
  function openTwo(program: string): { window: Window; second: string; file: string } {
    const second = box.module('second');
    const window = box.open([box.module('first'), second], box.program({}));
    window.setPath(program, second);
    const file = path.join(second, 'a.go');
    window.open(file);
    return { window, second, file };
  }

  test('starts with a golyze whose help exits with 2', async () => {
    const folder = box.module('a');
    const window = box.open([folder], box.program({ check: "echo 'usage: golyze lsp' >&2; exit 2" }));
    window.open(path.join(folder, 'a.go'));
    assert.ok(await holds(() => window.isServed(folder + '/a.go')));
    assert.deepEqual(texts(window), []);
  });

  test('is told when the program writes something else than the protocol', async () => {
    const folder = box.module('a');
    const program = box.program({ serve: 'echo hello; exec "$GOLYZE" lsp' });
    const window = box.open([folder], program);
    window.open(path.join(folder, 'a.go'));
    assert.ok(await holds(() => window.messages.length > 0));
    assert.deepEqual(texts(window), [`${program} lsp did not start.`]);
  });

  test('gives way to the next one when it has left a process that holds its output', async () => {
    const folder = box.module('a');
    const file = path.join(folder, 'a.go');
    // It ends by itself soon after the test.
    const background = 'sleep 20 &\nexec "$GOLYZE" "$@"';
    const window = box.open([folder], box.program({ check: background, serve: background }));
    window.open(file);
    assert.ok(await holds(() => window.isServed(file)));
    window.setPath(box.program({}));
    assert.ok(await holds(() => box.servers().length === 2 && window.isServed(file)));
    assert.deepEqual(texts(window), []);
  });

  test('is not missed in a folder that does not exist', async () => {
    const first = box.module('first');
    const window = box.open([first, box.at('missing')], box.program({}));
    window.open(path.join(first, 'a.go'));
    assert.ok(await holds(() => window.log.some((line) => line.includes('there is no such directory'))));
    assert.ok(await holds(() => window.isServed(path.join(first, 'a.go'))));
    assert.deepEqual(texts(window), []);
  });

  test('that hangs ends with the window', async () => {
    const folder = box.module('a');
    const file = path.join(folder, 'a.go');
    const window = box.open([folder], box.program({}));
    window.open(file);
    assert.ok(await holds(() => window.isServed(file)));
    const [{ pid }] = box.servers();
    process.kill(pid, 'SIGSTOP');
    await window.close();
    assert.ok(!isRunning(pid));
    assert.deepEqual(window.errors, []);
  });

  for (const [event, happen] of Object.entries({
    'when the window closes': (window: Window) => window.close(),
    'for a new golyze.path': (window: Window) => window.setPath(box.program({})),
  })) {
    test(`leaves no check that hangs and ignores SIGTERM ${event}`, async () => {
      const folder = box.module('a');
      const hung = box.at('hung');
      const check = `trap '' TERM\ntouch '${hung}'\nwhile :; do sleep 0.2; done`;
      const window = box.open([folder], box.program({ check }));
      window.open(path.join(folder, 'a.go'));
      assert.ok(await holds(() => existsSync(hung)));
      const [{ pid }] = box.starts();
      await happen(window);
      assert.ok(await holds(() => !isRunning(pid), 1000));
    });
  }

  test('leaves no process when it writes something else after a crash', async () => {
    const folder = box.module('a');
    const file = path.join(folder, 'a.go');
    const flag = box.at('crashed');
    const window = box.open(
      [folder],
      box.program({ serve: `[ ! -e '${flag}' ] || echo hello\ntouch '${flag}'\nexec "$GOLYZE" lsp` }),
    );
    window.open(file);
    assert.ok(await holds(() => window.isServed(file)));
    process.kill(box.servers()[0].pid, 'SIGKILL');
    assert.ok(await holds(() => window.log.some((line) => line.includes('will not be restarted'))));
    assert.ok(await holds(() => box.servers().every(({ pid }) => !isRunning(pid))));
  });

  test('is started again when it dies while it is written to', async () => {
    const folder = box.module('a');
    const file = path.join(folder, 'a.go');
    const window = box.open([folder], box.program({}));
    const document = window.open(file);
    assert.ok(await holds(() => window.isServed(file)));
    const [{ pid }] = box.servers();
    process.kill(pid, 'SIGSTOP');
    // More than a pipe holds, so that the write does not end.
    window.edit(document, `//${'x'.repeat(4_000_000)}\npackage a\n`);
    [1, 2, 3, 4].forEach(() => window.askForActions(document));
    await sleep(300);
    process.kill(pid, 'SIGKILL');
    assert.ok(await holds(() => box.servers().length === 2 && window.isServed(file)));
    assert.deepEqual(texts(window), []);
  });

  test('that does not start is told with the folder', async () => {
    const program = box.program({ serve: 'exit 3' });
    const { window } = openTwo(program);
    assert.ok(await holds(() => window.messages.length > 0));
    assert.deepEqual(texts(window), [`${program} lsp did not start in second.`]);
  });

  test('that cannot be started again is told once, with the folder', async () => {
    const program = box.program({});
    const { window, second, file } = openTwo(program);
    assert.ok(await holds(() => window.isServed(file)));
    const server = box.servers().find(({ cwd }) => cwd === second);
    assert.ok(server);
    rmSync(program);
    process.kill(server.pid, 'SIGKILL');
    assert.ok(await holds(() => window.messages.length > 0));
    await sleep(300);
    assert.deepEqual(texts(window), [`${program} lsp did not start in second.`]);
  });
});
