// Runs the tests with the extension loaded from this directory. Arguments name
// the windows to run, all without one. "none" is the tests that need no window, with
// the Node.js of VS Code, which is older than the one that runs this.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { golyzeBinaries, recorded } from './harness/golyze';
import { downloadVSCode, root, runMain, runSuite, type SuiteRun, type TestFiles, withTempDir } from './harness/vscode';

/** Fails when a server of the window outlives it, and kills that one. */
async function noServerIsLeft({ log }: TestFiles): Promise<void> {
  const servers = recorded(log).filter((start) => start.args === 'lsp');
  assert.equal(servers.length, 1);
  const [{ pid }] = servers;
  const running = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  // The extension host can end after the rest of VS Code.
  for (let i = 0; i < 100 && running(); i++) {
    await sleep(100);
  }
  if (running()) {
    process.kill(pid, 'SIGKILL');
    assert.fail(`the server ${pid} outlived VS Code`);
  }
}

const windows: Record<string, Pick<SuiteRun, 'suites'> & Partial<SuiteRun>> = {
  activation: { suites: ['activation', 'findings'] },
  server: { suites: ['server'] },
  closing: { suites: ['closing'], ended: noServerIsLeft },
  crashes: { suites: ['crashes'], workspace: 'folders', folder: 'two.code-workspace' },
  missing: { suites: ['missing'], withoutGolyze: true },
  module: { suites: ['module'], folder: 'greet' },
  configured: { suites: ['configured'], folder: 'greet' },
  outside: { suites: ['outside'], workspace: 'folders', folder: 'two.code-workspace' },
  trust: { suites: ['trust'], restricted: true },
  parity: { suites: ['parity'], workspace: 'parity' },
  fixall: {
    suites: ['fixall'],
    workspace: 'parity',
    settings: { 'editor.codeActionsOnSave': { 'source.fixAll.golyze': 'explicit' } },
  },
  folders: { suites: ['folders'], workspace: 'folders', folder: 'two.code-workspace' },
  links: { suites: ['links'], workspace: 'folders', folder: 'two.code-workspace' },
  names: { suites: ['names'], workspace: 'folders', folder: 'two.code-workspace' },
  linked: { suites: ['linked'], workspace: 'folders', folder: 'two.code-workspace' },
  absent: { suites: ['absent'], workspace: 'folders', folder: 'absent.code-workspace' },
  unusable: { suites: ['unusable'], workspace: 'folders', folder: 'three.code-workspace', withoutGolyze: true },
};

async function main(): Promise<void> {
  const names = process.argv.length > 2 ? process.argv.slice(2) : ['none', ...Object.keys(windows)];
  const executable = await downloadVSCode();
  await withTempDir(async (dir) => {
    const binaries = await golyzeBinaries(dir);
    for (const name of names) {
      console.log(`Window: ${name}`);
      if (name === 'none') {
        execFileSync(executable, [path.join(__dirname, 'runWindow.js'), 'rules'], {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', GOLYZE_BINARY: binaries.current },
          stdio: 'inherit',
        });
        continue;
      }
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
