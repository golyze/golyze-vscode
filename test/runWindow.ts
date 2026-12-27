// Runs the tests that need no VS Code: test/window has the parts of its API that
// the bundled extension uses. An argument runs only the tests whose name has it.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import Mocha from 'mocha';
import { latestGolyze } from './harness/golyze';
import { runMain, withTempDir } from './harness/vscode';

async function main(): Promise<void> {
  await withTempDir(async (dir) => {
    process.env.GOLYZE_BINARY = await latestGolyze(dir);
    const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 20_000 });
    mocha.fgrep(process.argv[2] ?? '');
    const rules = path.join(__dirname, 'window', 'rules');
    for (const file of readdirSync(rules).filter((name) => name.endsWith('.test.js'))) {
      mocha.addFile(path.join(rules, file));
    }
    const failures = await new Promise<number>((resolve) => mocha.run(resolve));
    if (failures > 0) {
      throw new Error(`${failures} tests failed`);
    }
  });
}

runMain(main);
