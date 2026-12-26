// Runs the tests with the extension loaded from this directory.
import { downloadVSCode, root, runSuite } from './harness/vscode';

async function main(): Promise<void> {
  await runSuite({
    executable: await downloadVSCode(),
    suites: ['activation'],
    workspace: 'workspace',
    extensionDevelopmentPath: root,
  });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
