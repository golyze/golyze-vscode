import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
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
// packages come from the dependencies in package.json, because the metafile of
// esbuild leaves out those that a package has bundled itself, as minimatch
// does. The other kinds of dependencies are the tools for the build and for the
// tests.
const readManifest = (dir) => JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));

function findPackage(name, from) {
  const dir = path.join(from, 'node_modules', name);
  if (existsSync(dir)) {
    // pnpm puts the dependencies of a package next to its real directory.
    return realpathSync(dir);
  }
  if (path.dirname(from) === from) {
    throw new Error(`${name} is not installed`);
  }
  return findPackage(name, path.dirname(from));
}

function collectPackages(dir, found = new Map()) {
  for (const name of Object.keys(readManifest(dir).dependencies ?? {})) {
    const dependency = findPackage(name, dir);
    if (!found.has(dependency)) {
      found.set(dependency, name);
      collectPackages(dependency, found);
    }
  }
  return found;
}

const licenses = [...collectPackages(import.meta.dirname)]
  .map(([dir, name]) => ({ dir, name, version: readManifest(dir).version }))
  .sort((a, b) => (`${a.name} ${a.version}` < `${b.name} ${b.version}` ? -1 : 1))
  .map(({ dir, name, version }) => {
    const files = readdirSync(dir).filter((file) => /^(licen[cs]e|thirdpartynotices)/i.test(file));
    if (files.length === 0) {
      throw new Error(`${dir} has no license file`);
    }
    return [`${name} ${version}`, ...files.map((file) => readFileSync(path.join(dir, file), 'utf8').trim())].join(
      '\n\n',
    );
  });
writeFileSync('dist/licenses.txt', `${licenses.join(`\n\n${'-'.repeat(80)}\n\n`)}\n`);
