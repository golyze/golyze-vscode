import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { downloadAndUnzipVSCode, runTests, TestRunFailedError } from '@vscode/test-electron';
import { type Binaries, recorder } from './golyze';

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

/**
 * Runs main and ends the process, also when something still runs: a download of
 * VS Code that broke off and was tried again leaves a tar that never ends.
 */
export function runMain(main: () => Promise<void>): void {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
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
  /** What to open of the workspace instead of all of it: a directory or a .code-workspace file. */
  folder?: string;
  extensionDevelopmentPath: string;
  /** Defaults to an empty directory. */
  extensionsDir?: string;
  binaries: Binaries;
  /** Leaves golyze out of the PATH, which has a recorder of it otherwise. */
  withoutGolyze?: boolean;
  /** Opens the workspace in Restricted Mode. */
  restricted?: boolean;
  /** Added to the settings of the user. */
  settings?: Record<string, unknown>;
  env?: Record<string, string>;
  /** Called when VS Code has ended, while the files of the window are still there. */
  ended?: (files: TestFiles) => Promise<void>;
}

const userSettings = {
  // The chat features watch the real home directory, past the temporary profile.
  'chat.disableAIFeatures': true,
  'telemetry.telemetryLevel': 'off',
  'security.workspace.trust.startupPrompt': 'never',
};

/** Starts VS Code with an empty profile and runs the suites in it. */
export async function runSuite(run: SuiteRun): Promise<void> {
  await withTempDir(async (temp) => {
    // The temporary directory of macOS is a link, and processes see where it leads.
    const dir = realpathSync(temp);
    const workspace = path.join(dir, 'ws');
    cpSync(path.join(fixtures, run.workspace), workspace, { recursive: true });
    const user = path.join(dir, 'user', 'User');
    mkdirSync(user, { recursive: true });
    writeFileSync(path.join(user, 'settings.json'), JSON.stringify({ ...userSettings, ...run.settings }));
    const files: TestFiles = {
      ...run.binaries,
      dir,
      log: path.join(dir, 'starts'),
      passed: path.join(dir, 'passed'),
    };
    if (!run.withoutGolyze) {
      recorder(path.join(dir, 'path', 'golyze'), files.current, files.log);
    }
    const debugPort = run.restricted ? await freePort() : undefined;
    await runTests({
      vscodeExecutablePath: run.executable,
      extensionDevelopmentPath: run.extensionDevelopmentPath,
      extensionTestsPath: path.join(root, 'out', 'test', 'suite', 'index.js'),
      extensionTestsEnv: {
        ...run.env,
        ...goEnv(),
        // Without a golyze that the machine has.
        PATH: [path.join(dir, 'path'), path.join(goEnv().GOROOT, 'bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(
          ':',
        ),
        GOLYZE_TEST_FILES: JSON.stringify(files),
        GOLYZE_TEST_SUITES: run.suites.join(','),
        ...(debugPort && { GOLYZE_TEST_DEBUG_PORT: String(debugPort) }),
      },
      enableWorkspaceTrust: run.restricted,
      launchArgs: [
        path.join(workspace, run.folder ?? ''),
        `--user-data-dir=${path.join(dir, 'user')}`,
        `--extensions-dir=${run.extensionsDir ?? path.join(dir, 'ext')}`,
        // Else VS Code takes the PATH of a login shell.
        '--force-disable-user-env',
        ...(debugPort ? [`--remote-debugging-port=${debugPort}`] : []),
      ],
    }).catch((error: unknown) => {
      const segfault = error instanceof TestRunFailedError && error.signal === 'SIGSEGV';
      if (!segfault || !existsSync(files.passed) || !canCrashAtEnd(readFileSync(files.passed, 'utf8'))) {
        throw error;
      }
      console.log('VS Code crashed while it ended, after all tests had passed.');
    });
    await run.ended?.(files);
  });
}

/**
 * Tells whether a version of VS Code can crash in the last moments of its main
 * process, where no extension runs. 1.95 has the fix:
 * https://github.com/microsoft/vscode/issues/192119
 */
function canCrashAtEnd(version: string): boolean {
  const [major, minor] = version.split('.').map(Number);
  return major === 1 && minor < 95;
}

/** What GOLYZE_TEST_FILES tells the suites. */
export interface TestFiles extends Binaries {
  /** A directory of the window, which it may write to. */
  dir: string;
  /** Where the recorders note their starts. */
  log: string;
  /** Gets the version of the VS Code that runs, once all tests have passed. */
  passed: string;
}

/** Keeps the caches of Go for suites that change the home directory. */
function goEnv(): Record<'GOROOT' | 'GOCACHE' | 'GOMODCACHE', string> {
  const names = ['GOROOT', 'GOCACHE', 'GOMODCACHE'];
  return JSON.parse(execFileSync('go', ['env', '-json', ...names], { encoding: 'utf8' })) as ReturnType<typeof goEnv>;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}
