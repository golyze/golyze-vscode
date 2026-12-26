import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

await build({
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  // The Node.js of the oldest VS Code that package.json allows.
  target: 'node20',
  external: ['vscode'],
});

// The licenses of the bundled packages ask for their text in every copy. The
// packages come from the lockfile, because the metafile of esbuild leaves out
// those that a package has bundled itself, as minimatch does. The other kinds
// of dependencies are the tools for the build and for the tests.
const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const licenses = Object.entries(packages)
  .filter(([dir, { dev, optional, devOptional }]) => dir !== '' && !dev && !optional && !devOptional)
  .map(([dir, { version }]) => {
    const files = readdirSync(dir).filter((file) => /^(licen[cs]e|thirdpartynotices)/i.test(file));
    if (files.length === 0) {
      throw new Error(`${dir} has no license file`);
    }
    const name = dir.split('node_modules/').at(-1);
    return [`${name} ${version}`, ...files.map((file) => readFileSync(path.join(dir, file), 'utf8').trim())].join(
      '\n\n',
    );
  });
writeFileSync('dist/licenses.txt', `${licenses.join(`\n\n${'-'.repeat(80)}\n\n`)}\n`);
