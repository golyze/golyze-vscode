// VS Code calls run() in its extension host.
import { readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import Mocha from 'mocha';
import * as vscode from 'vscode';
import { files } from './golyze';

export async function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 60_000 });
  for (const suite of (process.env.GOLYZE_TEST_SUITES ?? '').split(',')) {
    const dir = path.join(__dirname, suite);
    const files = readdirSync(dir).filter((file) => file.endsWith('.test.js'));
    if (files.length === 0) {
      throw new Error(`no test files in ${dir}`);
    }
    for (const file of files.sort()) {
      mocha.addFile(path.join(dir, file));
    }
  }
  const failures = await new Promise<number>((resolve) => mocha.run(resolve));
  if (failures > 0) {
    throw new Error(`${failures} tests failed`);
  }
  writeFileSync(files.passed, vscode.version);
}
