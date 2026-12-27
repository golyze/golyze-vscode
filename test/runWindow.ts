// Runs the tests that need no VS Code: test/window has the parts of its API that
// the bundled extension uses. The arguments are a directory of test/window and,
// to run only some of its tests, a part of their names.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import Mocha from 'mocha';
import { latestGolyze } from './harness/golyze';
import { runMain, withTempDir } from './harness/vscode';

async function main(): Promise<void> {
  await withTempDir(async (dir) => {
    process.env.GOLYZE_BINARY = await latestGolyze(dir);
    const [, , suite, name = ''] = process.argv;
    const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 60_000 });
    mocha.fgrep(name);
    const tests = path.join(__dirname, 'window', suite);
    for (const file of readdirSync(tests).filter((file) => file.endsWith('.test.js'))) {
      mocha.addFile(path.join(tests, file));
    }
    const failures = await new Promise<number>((resolve) => mocha.run(resolve));
    if (failures > 0) {
      throw new Error(`${failures} tests failed`);
    }
  });
}

runMain(main);
