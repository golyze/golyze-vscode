// Runs the tests with the extension loaded from this directory. Arguments name
// the windows to run, all without one.
import { golyzeBinaries } from './harness/golyze';
import { downloadVSCode, root, runMain, runSuite, type SuiteRun, withTempDir } from './harness/vscode';

const windows: Record<string, Pick<SuiteRun, 'suites'> & Partial<SuiteRun>> = {
  activation: { suites: ['activation', 'findings'] },
  server: { suites: ['server'] },
  missing: { suites: ['missing'], withoutGolyze: true },
  module: { suites: ['module'], folder: 'greet' },
  trust: { suites: ['trust'], restricted: true },
  parity: { suites: ['parity'], workspace: 'parity' },
  fixall: {
    suites: ['fixall'],
    workspace: 'parity',
    settings: { 'editor.codeActionsOnSave': { 'source.fixAll.golyze': 'explicit' } },
  },
  folders: { suites: ['folders'], workspace: 'folders', folder: 'two.code-workspace' },
  absent: { suites: ['absent'], workspace: 'folders', folder: 'absent.code-workspace' },
  unusable: { suites: ['unusable'], workspace: 'folders', folder: 'three.code-workspace', withoutGolyze: true },
};

async function main(): Promise<void> {
  const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(windows);
  const executable = await downloadVSCode();
  await withTempDir(async (dir) => {
    const binaries = await golyzeBinaries(dir);
    for (const name of names) {
      console.log(`Window: ${name}`);
      await runSuite({
        workspace: 'workspace',
        ...windows[name],
        executable,
        binaries,
        extensionDevelopmentPath: root,
      });
    }
  });
}

runMain(main);
