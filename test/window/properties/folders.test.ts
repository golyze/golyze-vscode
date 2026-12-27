import assert from 'node:assert/strict';
import { lstatSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import fc from 'fast-check';
import { mentions, property, User } from '../property';
import { holds, type Sandbox } from '../sandbox';

const places = ['a', 'a/sub', 'a/sub/deep', 'b', 'b/sub', 'c', 'c/sub'];
const links = ['a/l1', 'a/sub/l2', 'b/l3', 'l4'];
const place = fc.constantFrom(...places, ...links);
// What ".." means after a link depends on where that one leads.
const targets = [...places, 'a/l1/../sub', 'l4/../sub'];
const link = fc.constantFrom(...links);
const action = fc.oneof(
  {
    arbitrary: fc.record({ do: fc.constant('add'), places: fc.uniqueArray(place, { minLength: 1, maxLength: 3 }) }),
    weight: 5,
  },
  { arbitrary: fc.record({ do: fc.constant('remove'), place }), weight: 2 },
  { arbitrary: fc.record({ do: fc.constantFrom('start', 'dismiss'), index: fc.nat(3) }), weight: 4 },
  { arbitrary: fc.record({ do: fc.constantFrom('restart', 'settle', 'crash') }), weight: 3 },
  {
    arbitrary: fc.record({ do: fc.constant('link'), place: link, to: fc.constantFrom(...targets) }),
    weight: 3,
  },
);

function realPath(file: string): string | undefined {
  try {
    return realpathSync.native(file);
  } catch {
    return undefined;
  }
}

/** Where a directory is, or would be if it was created there. */
function placeOf(dir: string): string {
  return realPath(dir) ?? path.join(placeOf(path.dirname(dir)), path.basename(dir));
}

function setLink(box: Sandbox, at: string, to: string): void {
  rmSync(box.at(at), { force: true });
  symlinkSync(`${box.dir}/${to}`, box.at(at));
}

/** Names of folders, also ones that a message or a shell could take for something else. */
const name = fc.oneof(
  { arbitrary: fc.constantFrom('api', 'web', 'cli'), weight: 6 },
  {
    arbitrary: fc.constantFrom('my app', 'a, b', 'café', '日本語', "it's", '100%', '[id]', '$HOME', '-rf', '~'),
    weight: 2,
  },
  { arbitrary: fc.integer({ min: 8, max: 40 }).map((length) => 'api'.padEnd(length, '-service')), weight: 1 },
);
const paths = (minLength: number, maxLength: number) =>
  fc.uniqueArray(
    fc.tuple(fc.constantFrom('p1', 'p2', 'work/team'), name).map((parts) => parts.join('/')),
    { minLength, maxLength },
  );

suite('golyze', () => {
  property(
    'starts only where the user has allowed it, also when links change',
    {
      runs: 300,
      input: fc.record({
        links: fc.dictionary(link, fc.constantFrom(...targets, ...links), { noNullPrototype: true }),
        folders: fc.uniqueArray(place, { minLength: 2, maxLength: 3 }),
        actions: fc.array(action, { maxLength: 8 }),
      }),
    },
    async (box, { links, folders, actions }) => {
      places.forEach((at) => box.module(at));
      Object.entries(links).forEach(([at, to]) => setLink(box, at, to));
      let open = folders.map((at) => box.at(at));
      // Where the folders led when they were allowed.
      const allowed = open.map(placeOf);
      const wrong: string[] = [];
      const window = box.open(open, box.program({}));
      window.onStart = (dir) => {
        const at = realPath(dir) ?? '';
        if (!allowed.some((target) => `${at}/`.startsWith(`${target}/`))) {
          wrong.push(`${dir}, which is ${at}`);
        }
      };
      const user = new User(window);
      window.open(box.at('c/a.go'));
      for (const action of actions) {
        switch (action.do) {
          case 'add': {
            const { places } = action as { places: string[] };
            const added = places.map((at) => box.at(at)).filter((dir) => !open.includes(dir));
            window.setFolders((open = [...open, ...added]));
            break;
          }
          case 'remove': {
            const removed = box.at((action as { place: string }).place);
            const next = open.filter((dir, i) => i === 0 || dir !== removed);
            if (next.length > 1 && next.length < open.length) {
              window.setFolders((open = next));
            }
            break;
          }
          case 'start':
          case 'dismiss': {
            const { questions } = user;
            const question = questions[(action as { index: number }).index % questions.length];
            if (question !== undefined) {
              if (action.do === 'start') {
                allowed.push(...user.named(question.shown, box.dir).map(placeOf));
              }
              question.press(action.do === 'start' ? 'Start' : undefined);
            }
            break;
          }
          case 'restart':
            void window.restart();
            break;
          case 'crash':
            box.crash();
            break;
          case 'link': {
            const { place, to } = action as { place: string; to: string };
            if (lstatSync(box.at(place), { throwIfNoEntry: false })?.isSymbolicLink() !== false) {
              setLink(box, place, to);
            }
            break;
          }
          case 'settle':
            await holds(() => false, 60);
        }
        await tick();
      }
      await holds(() => wrong.length > 0, 150);
      assert.deepEqual(wrong, []);
    },
  );
});

suite('an added folder', () => {
  property(
    'gets findings once Start was pressed in every question',
    {
      runs: 120,
      input: fc.record({
        paths: paths(2, 6),
        /** The sizes of the groups in which the folders are added. */
        groups: fc.array(fc.constantFrom(1, 1, 2, 3), { minLength: 1, maxLength: 4 }),
        fileFirst: fc.boolean(),
        restarts: fc.array(fc.boolean(), { maxLength: 4 }),
      }),
    },
    async (box, { paths, groups, fileFirst, restarts }) => {
      const first = ['first/one', 'first/two'].map((at) => box.module(at));
      const added = paths.map((at) => box.module(at));
      const window = box.open(first, box.program({}));
      const user = new User(window);
      if (fileFirst) {
        window.open(path.join(first[0], 'a.go'));
      }
      for (let i = 0, group = 0; i < added.length; group++) {
        i += groups[group % groups.length];
        window.setFolders([...first, ...added.slice(0, i)]);
        if (restarts[group]) {
          void window.restart();
        }
      }
      const documents = [...first, ...added].map((dir) => window.open(path.join(dir, 'a.go')));
      const missing = () => documents.filter((document) => window.findingsOf(document) === 0);
      await holds(() => {
        user.questions.forEach(({ press }) => press('Start'));
        return missing().length === 0;
      });
      assert.deepEqual(
        missing().map(({ fileName }) => fileName),
        [],
      );
    },
  );
});

suite('the messages', () => {
  property(
    'name every folder that has the same problem or question',
    {
      runs: 100,
      input: fc.record({
        paths: paths(1, 8),
        cause: fc.constantFrom('added', '/opt/nowhere/golyze', 'bin/golyze', '${env:HOME}/golyze', 'broken'),
      }),
    },
    async (box, { paths, cause }) => {
      const dirs = paths.map((at) => box.module(at));
      const first = ['first/one', 'first/two'].map((at) => box.module(at));
      const program = cause === 'broken' ? box.program({ check: 'echo broken >&2; exit 1' }) : cause;
      const window = cause === 'added' ? box.open(first, box.program({})) : box.open(dirs, program);
      const user = new User(window);
      window.open(path.join(cause === 'added' ? first[0] : dirs[0], 'a.go'));
      if (cause === 'added') {
        window.setFolders([...first, ...dirs]);
      }
      const unnamed = () => {
        const named = user.shown.flatMap(({ shown }) => user.named(shown, box.dir));
        return dirs.filter((dir) => !named.includes(dir));
      };
      // A window with one folder needs no name.
      const done = () => user.shown.length > 0 && (window.openFolders.length === 1 || unnamed().length === 0);
      assert.ok(await holds(done), `not named: ${unnamed().join()}; ${JSON.stringify(user.shown)}`);
      assert.ok(cause !== 'broken' || user.all.some(({ text }) => mentions(text, program)));
    },
  );
});
