import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Returns the root of the module that a file is in when the folder lies below
 * it and a golyze.yaml applies to the file. golyze would check the file only with
 * the root as the folder, and checks none without a golyze.yaml.
 */
export function moduleAbove(folder: string, file: string): string | undefined {
  const root = ancestors(path.dirname(file)).find((dir) => isFile(path.join(dir, 'go.mod')));
  if (root === undefined || !isBelow(root, folder)) {
    return undefined;
  }
  const configured = ancestors(path.dirname(file)).some((dir) => existsSync(path.join(dir, 'golyze.yaml')));
  return configured ? root : undefined;
}

/** Returns dir and all directories above it, the nearest first. */
function ancestors(dir: string): string[] {
  const parent = path.dirname(dir);
  return parent === dir ? [dir] : [dir, ...ancestors(parent)];
}

function isBelow(root: string, dir: string): boolean {
  return ancestors(dir).slice(1).includes(root);
}

function isFile(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
}
