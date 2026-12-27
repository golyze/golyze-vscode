import assert from 'node:assert/strict';
import path from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import fc from 'fast-check';
import { anyProgram, badProgram, goodProgram, hangingProgram, isGood, type Program, write } from '../programs';
import { mentions, property, User } from '../property';
import { holds, isRunning, type Sandbox, source } from '../sandbox';
import type { Document, Window } from '../window';

/** What a user or the system waits for before the next step. */
const wait = fc.constantFrom('nothing', 'a start', 'a server', 'findings');
const folder = fc.nat(2);
const action = fc.oneof(
  { arbitrary: fc.record({ do: fc.constant('path'), program: fc.nat(2), folder: fc.option(folder), wait }), weight: 5 },
  { arbitrary: fc.record({ do: fc.constant('restart'), wait }), weight: 3 },
  { arbitrary: fc.record({ do: fc.constantFrom('crash', 'hang'), folder, wait }), weight: 3 },
  { arbitrary: fc.record({ do: fc.constantFrom('remove', 'add'), folder: fc.constantFrom(1, 2), wait }), weight: 2 },
  { arbitrary: fc.record({ do: fc.constantFrom('edit', 'close', 'open'), folder, wait }), weight: 1 },
);

interface Life {
  folders: number;
  programs: Program[];
  first: string;
  actions: { do: string; program?: number; folder?: number | null; wait: string }[];
}

function life(program: fc.Arbitrary<Program>): fc.Arbitrary<Life> {
  return fc.record({
    folders: fc.integer({ min: 1, max: 3 }),
    programs: fc.array(program, { minLength: 1, maxLength: 2 }),
    first: wait,
    actions: fc.array(action, { minLength: 1, maxLength: 7 }),
  });
}

/** The servers that run in a directory. */
function serversIn(box: Sandbox, dir: string): number[] {
  return box
    .servers()
    .filter(({ cwd, pid }) => cwd === dir && isRunning(pid))
    .map(({ pid }) => pid);
}

/** Opens a window and lets a user and the system act on it. */
async function live(box: Sandbox, { folders, programs, first, actions }: Life) {
  const dirs = ['a', 'b', 'c'].map((name) => box.module(name));
  const all = [box.program({}), ...programs.map((program) => write(box, program))];
  const documents = new Map<string, Document>();
  let open = dirs.slice(0, folders);
  const window = box.open(open, all[0]);
  const user = new User(window);
  const openFile = (dir: string) => {
    const document = documents.get(dir) ?? window.open(path.join(dir, 'a.go'));
    documents.set(dir, document);
    return document;
  };
  const waitFor = async (what: string) => {
    const before = box.starts().length;
    const happened: Record<string, () => boolean> = {
      'a start': () => box.starts().length > before,
      'a server': () => open.some((dir) => serversIn(box, dir).length > 0),
      findings: () => [...documents.values()].some((document) => window.findingsOf(document) > 0),
    };
    await (what in happened ? holds(happened[what], 300) : tick());
  };
  open.forEach(openFile);
  await waitFor(first);
  for (const { do: what, program = 0, folder = null, wait } of actions) {
    const dir = dirs[folder ?? 0];
    switch (what) {
      case 'path':
        if (folder === null) {
          dirs.forEach((each) => window.setPath(undefined, each));
        }
        window.setPath(all[program % all.length], folder === null ? '' : dir);
        break;
      case 'restart':
        void window.restart();
        break;
      case 'crash':
      case 'hang':
        serversIn(box, dir).forEach((pid) => process.kill(pid, what === 'hang' ? 'SIGSTOP' : 'SIGKILL'));
        break;
      case 'remove':
      case 'add': {
        // VS Code restarts the extensions when a window gets its second folder or loses it.
        const next = dirs.filter((each) => (each === dir ? what === 'add' : open.includes(each)));
        if (open.length > 1 && next.length > 1 && next.length !== open.length) {
          open = next;
          window.setFolders(open);
          user.questions.forEach(({ press }) => press('Start'));
          openFile(dir);
        }
        break;
      }
      case 'edit':
        window.edit(openFile(dir), `${source}\nvar W interface{}\n`);
        break;
      case 'close':
        if (documents.has(dir)) {
          window.closeDocument(openFile(dir));
          documents.delete(dir);
        }
        break;
      case 'open':
        openFile(dir);
    }
    await waitFor(wait);
  }
  return { window, user, dirs, open, files: new Map(open.map((dir) => [dir, openFile(dir)])) };
}

suite('whatever has happened', () => {
  property(
    'a golyze.path that works or the restart command brings one server back to each folder',
    { runs: 120, input: fc.record({ life: life(anyProgram), restart: fc.boolean() }) },
    async (box, { life, restart }) => {
      const { window, user, dirs, open, files } = await live(box, life);
      dirs.forEach((dir) => window.setPath(undefined, dir));
      window.setPath(box.program({}));
      if (restart) {
        void window.restart();
      }
      const missing = () => open.filter((dir) => window.findingsOf(files.get(dir) as Document) === 0);
      await holds(() => {
        // A question can come some time after its folder was added.
        user.questions.forEach(({ press }) => press('Start'));
        return missing().length === 0;
      });
      assert.deepEqual(missing(), [], 'folders without findings');
      const servers = () => dirs.map((dir) => serversIn(box, dir).length);
      const expected = dirs.map((dir) => (open.includes(dir) ? 1 : 0));
      await holds(() => String(servers()) === String(expected));
      assert.deepEqual(servers(), expected, 'servers per folder');
    },
  );

  property(
    'a window that has closed leaves no program behind',
    { runs: 180, input: life(fc.oneof(hangingProgram, anyProgram)) },
    async (box, actions) => {
      const { window } = await live(box, actions);
      await window.close();
      const left = () => box.starts().filter(({ pid }) => isRunning(pid));
      await holds(() => left().length === 0, 1000);
      assert.deepEqual(left(), []);
      assert.deepEqual(window.errors, []);
    },
  );
});

suite('a folder', () => {
  property(
    'has findings, or a message says that its program does not work',
    {
      runs: 120,
      input: fc.record({
        programs: fc.array(fc.oneof(goodProgram, badProgram), { minLength: 1, maxLength: 3 }),
        folders: fc.array(fc.nat(2), { minLength: 1, maxLength: 4 }),
      }),
    },
    async (box, { programs, folders }) => {
      const files = programs.map((program) => write(box, program));
      const dirs = folders.map((_, i) => box.module(`folder-${i}`));
      const window: Window = box.open(dirs, files[0]);
      const user = new User(window);
      const blamed = (file: string) => user.all.some(({ text }) => mentions(text, file));
      folders.forEach((program, i) => window.setPath(files[program % files.length], dirs[i]));
      const documents = dirs.map((dir) => window.open(path.join(dir, 'a.go')));
      for (const [i, program] of folders.entries()) {
        const index = program % programs.length;
        if (isGood(programs[index])) {
          assert.ok(await holds(() => window.findingsOf(documents[i]) > 0), `no findings in ${dirs[i]}`);
        } else {
          assert.ok(await holds(() => blamed(files[index])), `no message about ${files[index]}`);
          assert.equal(window.findingsOf(documents[i]), 0);
        }
      }
      await window.close();
      programs.forEach((program, i) => assert.ok(!isGood(program) || !blamed(files[i]), JSON.stringify(user.all)));
    },
  );
});
