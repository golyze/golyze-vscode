// Installs golyze.vsix into an empty profile and runs the tests against the
// installed extension.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { resolveCliPathFromVSCodeExecutablePath } from '@vscode/test-electron';
import { golyzeBinaries } from './harness/golyze';
import { downloadVSCode, fixtures, root, runSuite, withTempDir } from './harness/vscode';

async function main(): Promise<void> {
  const executable = await downloadVSCode();
  await withTempDir(async (dir) => {
    const extensionsDir = path.join(dir, 'ext');
    execFileSync(
      resolveCliPathFromVSCodeExecutablePath(executable),
      [
        `--user-data-dir=${path.join(dir, 'user')}`,
        `--extensions-dir=${extensionsDir}`,
        '--install-extension',
        path.join(root, 'golyze.vsix'),
      ],
      { stdio: 'inherit' },
    );
    const binaries = await golyzeBinaries(path.join(dir, 'golyze'));
    execFileSync(binaries.current, ['--version'], { stdio: 'inherit' });
    await runSuite({
      executable,
      binaries,
      suites: ['installed', 'activation', 'findings'],
      workspace: 'workspace',
      // VS Code needs an extension under development to run tests. This one
      // is empty, so that golyze comes from the installation.
      extensionDevelopmentPath: path.join(fixtures, 'host'),
      extensionsDir,
      env: { GOLYZE_TEST_EXTENSIONS_DIR: extensionsDir },
    });
  });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
