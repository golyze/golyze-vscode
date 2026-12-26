import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { downloadAndUnzipVSCode, runTests } from '@vscode/test-electron';

// The compiled file is out/test/harness/vscode.js.
export const root = path.resolve(__dirname, '../../..');

export const fixtures = path.join(root, 'test', 'fixtures');

/**
 * Downloads the VS Code that VSCODE_VERSION names and returns its executable.
 * "minimum" is the oldest version that package.json allows; the default is
 * "stable".
 */
export function downloadVSCode(): Promise<string> {
  let version = process.env.VSCODE_VERSION || 'stable';
  if (version === 'minimum') {
    const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      engines: { vscode: string };
    };
    version = manifest.engines.vscode.replace(/^\^/, '');
  }
  return downloadAndUnzipVSCode({ version, cachePath: path.join(root, '.vscode-test') });
}

/** Calls fn with a new directory, and removes it afterwards. */
export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  // macOS limits the path of the socket VS Code creates below its profile to
  // 103 characters, so the name stays short.
  const dir = mkdtempSync(path.join(tmpdir(), 'gz-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

export interface SuiteRun {
  executable: string;
  /** Directories of test/suite, run in this order in one window. */
  suites: string[];
  /** The directory of test/fixtures to open. Tests get a copy they may edit. */
  workspace: string;
  extensionDevelopmentPath: string;
  /** Defaults to an empty directory. */
  extensionsDir?: string;
  env?: Record<string, string>;
}

// The chat features watch the real home directory, past the temporary profile.
const userSettings = {
  'chat.disableAIFeatures': true,
  'telemetry.telemetryLevel': 'off',
};

/** Starts VS Code with an empty profile and runs the suites in it. */
export async function runSuite(run: SuiteRun): Promise<void> {
  await withTempDir(async (dir) => {
    const workspace = path.join(dir, 'ws');
    cpSync(path.join(fixtures, run.workspace), workspace, { recursive: true });
    const user = path.join(dir, 'user', 'User');
    mkdirSync(user, { recursive: true });
    writeFileSync(path.join(user, 'settings.json'), JSON.stringify(userSettings));
    await runTests({
      vscodeExecutablePath: run.executable,
      extensionDevelopmentPath: run.extensionDevelopmentPath,
      extensionTestsPath: path.join(root, 'out', 'test', 'suite', 'index.js'),
      extensionTestsEnv: { ...run.env, GOLYZE_TEST_SUITES: run.suites.join(',') },
      launchArgs: [
        workspace,
        `--user-data-dir=${path.join(dir, 'user')}`,
        `--extensions-dir=${run.extensionsDir ?? path.join(dir, 'ext')}`,
      ],
    });
  });
}
