import assert from 'node:assert/strict';
import { existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setImmediate, setTimeout as sleep } from 'node:timers/promises';
import { holds, isRunning, Sandbox } from '../sandbox';
import type { Document, Window } from '../window';

suite('a folder', () => {
  let box: Sandbox;

  setup(() => {
    box = new Sandbox();
  });

  teardown(() => box.end());

  test('that is a link out of a served one starts nothing before the answer', async () => {
    const first = box.module('first');
    const outside = box.module('outside');
    const link = path.join(first, 'link');
    symlinkSync(outside, link);
    const window = box.open([first], box.program({}));
    window.open(path.join(first, 'a.go'));
    assert.ok(await holds(() => box.servers().length === 1));
    window.answer = () => {
      assert.ok(box.starts().every(({ cwd }) => cwd !== outside));
      return 'Start';
    };
    window.setFolders([first, link]);
    assert.ok(await holds(() => box.servers().some(({ cwd }) => cwd === outside)));
    assert.equal(window.messages.length, 1);
    assert.ok(window.messages[0].text.includes(link));
  });

  /** Opens a link to a part of a served folder, and then makes it lead to another directory. */
  async function openMoved(target: string): Promise<{ window: Window; link: string; pid: number }> {
    const first = box.module('first');
    const part = box.module('first', 'part');
    const link = path.join(first, 'link');
    symlinkSync(part, link);
    const window = box.open([first], box.program({}));
    window.open(path.join(first, 'a.go'));
    window.setFolders([first, link]);
    window.open(path.join(link, 'a.go'));
    // The server of the first folder has its features for the files of the link too.
    assert.ok(await holds(() => window.log.filter((line) => line.includes(' is golyze ')).length === 2));
    assert.equal(window.messages.length, 0);
    const server = box.servers().find(({ cwd }) => cwd === part);
    assert.ok(server);
    rmSync(link);
    symlinkSync(target, link);
    return { window, link, pid: server.pid };
  }

  for (const [event, happen] of Object.entries({
    'the restart command': ({ window }: { window: Window }) => void window.restart(),
    'a crash': ({ pid }: { pid: number }) => void process.kill(pid, 'SIGKILL'),
  })) {
    test(`whose link leads elsewhere by now is asked about after ${event}`, async () => {
      const outside = box.module('outside');
      const moved = await openMoved(outside);
      const { window, link } = moved;
      // The server of the first folder also tells that it does not check the link.
      const questions: { text: string; press: (button: string) => void }[] = [];
      window.answer = ({ text, buttons }) =>
        buttons.includes('Start') ? new Promise((press) => questions.push({ text, press })) : undefined;
      happen(moved);
      assert.ok(await holds(() => questions.length > 0));
      assert.ok(questions[0].text.includes(link), questions[0].text);
      await sleep(300);
      assert.ok(box.starts().every(({ cwd }) => cwd !== outside));
      questions[0].press('Start');
      assert.ok(await holds(() => box.servers().some(({ cwd }) => cwd === outside)));
      assert.equal(questions.length, 1);
    });
  }

  for (const [event, happen] of Object.entries({
    saved: (window: Window, document: Document) => window.save(document),
    edited: (window: Window, document: Document) => window.edit(document, 'package a\n\nvar V int\n'),
    // Before a save, when the settings say so.
    fixed: (window: Window, document: Document) => window.askForActions(document, 'source.fixAll.golyze'),
  })) {
    test(`that has become a link to elsewhere is asked about when a file is ${event}`, async () => {
      const first = box.module('first');
      const part = box.module('first', 'part');
      const outside = box.module('outside');
      const window = box.open([first], box.program({}));
      window.open(path.join(first, 'a.go'));
      window.setFolders([first, part]);
      const document = window.open(path.join(part, 'a.go'));
      const checked = () => window.log.filter((line) => line.startsWith(`golyze checked ${part}`)).length;
      assert.ok(await holds(() => checked() > 0));
      rmSync(part, { recursive: true });
      symlinkSync(outside, part);
      const before = checked();
      happen(window, document);
      assert.ok(await holds(() => window.messages.some(({ buttons }) => buttons.includes('Start'))));
      await sleep(300);
      assert.equal(checked(), before);
    });
  }

  test('whose target cannot be found out any more is asked about, and does not start', async () => {
    const first = box.module('first');
    const part = box.module('first', 'part');
    const window = box.open([first], box.program({}));
    window.open(path.join(first, 'a.go'));
    window.setFolders([first, part]);
    const document = window.open(path.join(part, 'a.go'));
    assert.ok(await holds(() => window.log.some((line) => line.startsWith(`golyze checked ${part}`))));
    const server = box.servers().find(({ cwd }) => cwd === part);
    assert.ok(server);
    rmSync(part, { recursive: true });
    symlinkSync(part, part);
    const starts = () => box.starts().filter(({ cwd }) => cwd === part).length;
    const before = starts();
    window.answer = ({ buttons }) => (buttons.includes('Start') ? 'Start' : undefined);
    window.edit(document, 'package a\n\nvar V int\n');
    assert.ok(await holds(() => window.messages.some(({ text }) => text.includes('It cannot be found out'))));
    await sleep(300);
    assert.equal(window.messages.filter(({ buttons }) => buttons.includes('Start')).length, 1);
    assert.ok(!isRunning(server.pid));
    assert.equal(starts(), before);
  });

  test('that is written in another case than on the disk is checked', async function () {
    box.module('Module');
    const folder = box.at('mODULE');
    if (!existsSync(folder)) {
      this.skip();
    }
    const window = box.open([folder], box.program({}));
    window.open(path.join(folder, 'a.go'));
    assert.ok(await holds(() => window.log.some((line) => line.startsWith('golyze checked'))), window.log.join('\n'));
  });

  test('whose link has changed starts nothing once the window closes', async () => {
    const first = box.module('first');
    const link = path.join(first, 'link');
    symlinkSync(box.module('first', 'part'), link);
    const window = box.open([first, link], box.program({}));
    rmSync(link);
    symlinkSync(box.module('first', 'other'), link);
    // The start looks for the folders by now, and has not compared them.
    window.open(path.join(first, 'a.go'));
    await setImmediate();
    let starts = 0;
    window.onStart = () => starts++;
    await window.close();
    await sleep(300);
    assert.equal(starts, 0);
  });

  test('that did not exist is asked about when it comes as a link to elsewhere', async () => {
    const first = box.module('first');
    const link = path.join(first, 'link');
    const outside = box.module('outside');
    const window = box.open([first, link], box.program({}));
    window.open(path.join(first, 'a.go'));
    assert.ok(await holds(() => window.log.some((line) => line.includes('there is no such directory'))));
    symlinkSync(outside, link);
    void window.restart();
    assert.ok(await holds(() => window.messages.length > 0));
    await sleep(300);
    assert.ok(box.starts().every(({ cwd }) => cwd !== outside));
  });

  test('that did not exist is not asked about when it comes as a directory', async () => {
    const first = box.module('first');
    const window = box.open([first, path.join(first, 'late')], box.program({}));
    window.open(path.join(first, 'a.go'));
    assert.ok(await holds(() => window.log.some((line) => line.includes('there is no such directory'))));
    const late = box.module('first', 'late');
    void window.restart();
    assert.ok(await holds(() => box.servers().some(({ cwd }) => cwd === late)));
    assert.equal(window.messages.length, 0);
  });

  test('whose link leads through another one is asked about when that leads elsewhere', async () => {
    const first = box.module('first');
    box.module('outside', 'sub');
    const outside = box.module('outside', 'part');
    const { window, link } = await openMoved('d/../part');
    // Without looking at the links, this path is the one from before.
    symlinkSync(box.at('outside', 'sub'), path.join(first, 'd'));
    assert.ok(existsSync(link));
    void window.restart();
    assert.ok(await holds(() => window.messages.some(({ buttons }) => buttons.includes('Start'))));
    await sleep(300);
    assert.ok(box.starts().every(({ cwd }) => cwd !== outside));
  });

  test('whose link has changed since the question is asked about again', async () => {
    const first = box.module('first');
    const link = path.join(first, 'link');
    symlinkSync(box.module('one'), link);
    const other = box.module('other');
    const window = box.open([first], box.program({}));
    window.open(path.join(first, 'a.go'));
    const starts: (() => void)[] = [];
    window.answer = () => new Promise((resolve) => starts.push(() => resolve('Start')));
    window.setFolders([first, link]);
    assert.ok(await holds(() => starts.length === 1));
    rmSync(link);
    symlinkSync(other, link);
    starts[0]();
    assert.ok(await holds(() => starts.length === 2));
    assert.ok(box.starts().every(({ cwd }) => cwd !== other));
    starts[1]();
    assert.ok(await holds(() => box.servers().some(({ cwd }) => cwd === other)));
  });

  test('whose link leads to another part of a served one is not asked about', async () => {
    const other = box.module('first', 'other');
    const { window } = await openMoved(other);
    void window.restart();
    assert.ok(await holds(() => box.servers().some(({ cwd }) => cwd === other)));
    assert.equal(window.messages.length, 0);
  });

  test('in a link that leads elsewhere by now is asked about like the link', async () => {
    const before = box.module('before');
    box.module('before', 'sub');
    const after = box.module('after');
    box.module('after', 'sub');
    const link = box.at('link');
    symlinkSync(before, link);
    const inner = path.join(link, 'sub');
    const window = box.open([box.module('first'), inner, link], box.program({}));
    window.open(path.join(inner, 'a.go'));
    assert.ok(await holds(() => box.servers().length === 3));
    rmSync(link);
    symlinkSync(after, link);
    // Only the inner one starts again, while the link still has a server.
    window.setPath(box.program({}), inner);
    assert.ok(await holds(() => window.messages.length > 0));
    await sleep(300);
    assert.deepEqual(
      box.starts().filter(({ cwd }) => cwd.startsWith(after)),
      [],
    );
  });

  test('with a link to another module is told that golyze does not check it', async () => {
    const first = box.module('first');
    const lib = box.module('lib');
    symlinkSync(lib, path.join(first, 'lib'));
    const window = box.open([first], box.program({}));
    window.open(path.join(first, 'lib', 'a.go'));
    assert.ok(await holds(() => window.messages.length > 0));
    assert.ok(window.messages[0].text.includes(lib), window.messages[0].text);
    assert.deepEqual(window.messages[0].buttons, ['Open Module Root']);
  });

  test('below the root of a module is told once a configuration is added', async () => {
    const root = box.module('root');
    const folder = box.package('root', 'sub');
    rmSync(path.join(root, '.golyze.yaml'));
    const window = box.open([folder], box.program({}));
    const document = window.open(path.join(folder, 'a.go'));
    assert.ok(await holds(() => window.isServed(document.fileName)));
    assert.equal(window.messages.length, 0);
    writeFileSync(path.join(root, '.golyze.yaml'), 'extends:\n  - golyze:recommended\n');
    window.save(document);
    assert.ok(await holds(() => window.messages.length > 0));
    assert.ok(window.messages[0].text.includes(root), window.messages[0].text);
  });

  test('that links to a part of an open module offers no button', async () => {
    const root = box.module('root');
    const link = box.at('part');
    symlinkSync(box.package('root', 'sub'), link);
    const window = box.open([link, root], box.program({}));
    window.open(path.join(link, 'a.go'));
    assert.ok(await holds(() => window.messages.length > 0));
    assert.deepEqual(window.messages[0].buttons, []);
    assert.ok(window.messages[0].text.startsWith(`Open its files from the folder ${root}`), window.messages[0].text);
  });
});
