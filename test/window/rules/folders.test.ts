import assert from 'node:assert/strict';
import { rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { holds, Sandbox } from '../sandbox';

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
