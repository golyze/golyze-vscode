import assert from 'node:assert/strict';
import path from 'node:path';
import { holds, Sandbox } from '../sandbox';
import type { Window } from '../window';

/** What VS Code would not show as it is: characters without a width, and line breaks. */
const unseen = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

suite('a message', () => {
  let box: Sandbox;

  setup(() => {
    box = new Sandbox();
  });

  teardown(() => box.end());

  /** Opens a window with a server, to which a test adds folders. */
  async function openFirst(): Promise<{ window: Window; first: string }> {
    const first = box.module('first');
    const window = box.open([first], box.program({}));
    window.open(path.join(first, 'a.go'));
    assert.ok(await holds(() => window.isServed(path.join(first, 'a.go'))));
    return { window, first };
  }

  /** The folders whose path the shown part of no message has, other than as the start of a longer one. */
  function unnamed(window: Window, folders: string[]): string[] {
    const names = (text: string, folder: string) => text.split(folder).some((rest, i) => i > 0 && /^\W/.test(rest));
    return folders.filter((folder) => !window.messages.some(({ shown }) => names(shown, folder)));
  }

  test('names all folders that have the same unusable golyze.path', async () => {
    const names = ['api', 'web', 'cli', 'worker'];
    const folders = names.map((name) => box.module(name));
    const window = box.open(folders, box.at('nowhere', 'a-long-directory-name'.repeat(8), 'golyze'));
    window.open(path.join(folders[0], 'a.go'));
    assert.ok(await holds(() => window.messages.length > 0));
    assert.equal(window.messages.length, 1);
    const [{ shown }] = window.messages;
    assert.ok(shown.includes(names.join(', ')), shown);
  });

  test('tells two folders with the same name apart', async () => {
    const { window, first } = await openFirst();
    const folders = [box.module('p1', 'api'), box.module('p2', 'api')];
    window.setFolders([first, folders[0]]);
    window.setFolders([first, ...folders]);
    assert.ok(await holds(() => unnamed(window, folders).length === 0), JSON.stringify(window.messages));
  });

  test('shows all of many added folders', async () => {
    const { window, first } = await openFirst();
    const folders = Array.from({ length: 30 }, (_, i) => box.module(`service-with-a-long-name-${i}`));
    window.setFolders([first, ...folders]);
    assert.ok(await holds(() => unnamed(window, folders).length === 0), unnamed(window, folders).join());
  });

  for (const [title, name] of [
    ['a Markdown link', '[docs](file:notes)'],
    ['characters that nobody would see', 'x\u202Ey\nz'],
  ]) {
    test(`shows ${title} in the name of a folder as it is written`, async () => {
      const { window, first } = await openFirst();
      window.setFolders([first, box.module(name)]);
      assert.ok(await holds(() => window.messages.length > 0));
      const [{ text }] = window.messages;
      assert.ok(!text.includes(']('), text);
      assert.doesNotMatch(text.replaceAll(']\u200b(', ']('), unseen);
    });
  }
});
