import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Returns the root of the module that a file is in when the folder lies below
 * it and a golyze.yaml applies to the file. golyze would check the file only with
 * the root as the folder, and checks none without a golyze.yaml.
 */
export function moduleAbove(folder: string, file: string): string | undefined {
  const root = moduleRoot(path.dirname(file));
  if (root === undefined || !isBelow(root, folder)) {
    return undefined;
  }
  const configured = ancestors(path.dirname(file)).some((dir) => existsSync(path.join(dir, 'golyze.yaml')));
  return configured ? root : undefined;
}

/**
 * Returns which of the folders the Go files in dir belong to: the innermost one
 * that has the root of their module, so that one server checks all of a module.
 * When none has it, the innermost one that has dir.
 */
export function ownerOf(dir: string, folders: readonly string[]): string | undefined {
  const root = moduleRoot(dir);
  return (root === undefined ? undefined : innermost(root, folders)) ?? innermost(dir, folders);
}

/** Returns the innermost of the folders that is dir or has it. */
function innermost(dir: string, folders: readonly string[]): string | undefined {
  return ancestors(dir).find((at) => folders.includes(at));
}

/**
 * Tells whether dir lies in one of the folders, both as it is written and where
 * links lead. A directory that does not exist lies in none: a link can take its
 * place later.
 */
export function liesIn(dir: string, folders: readonly string[]): boolean {
  const target = realPath(dir);
  const targets = folders.map(realPath).filter((folder) => folder !== undefined);
  return innermost(dir, folders) !== undefined && target !== undefined && innermost(target, targets) !== undefined;
}

function realPath(dir: string): string | undefined {
  try {
    return realpathSync.native(dir);
  } catch {
    return undefined;
  }
}

function moduleRoot(dir: string): string | undefined {
  return ancestors(dir).find((at) => isFile(path.join(at, 'go.mod')));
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
