import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/** A module that golyze does not check from a folder, since its root is not in that folder. */
export interface OutsideModule {
  root: string;
  /** The link in the folder that leads out of it to the module. Without one, the folder is a part of the module. */
  link?: string;
}

/**
 * Returns the module of the Go files in a directory of a folder when golyze does not
 * check it from there, although a .golyze.yaml applies to them. It follows links, as
 * golyze does to tell what is trusted, but not one of a file: go takes that for a file
 * of the directory which has the link.
 */
export function outsideModule(folder: string, dir: string): OutsideModule | undefined {
  const realFolder = realPath(folder);
  const realDir = realPath(dir);
  if (realFolder === undefined || realDir === undefined) {
    return undefined;
  }
  const root = moduleRoot(realDir);
  const configured = ancestors(realDir).some((at) => existsSync(path.join(at, '.golyze.yaml')));
  if (root === undefined || !configured || isIn(realFolder, root)) {
    return undefined;
  }
  // The root can lie above the folder and yet be reached by a link: when the folder
  // has a module of its own, that one is checked.
  if (moduleRoot(realFolder) === root) {
    return { root };
  }
  const outside = ancestors(dir).filter((at) => isIn(folder, at) && !liesIn(at, [folder]));
  return { root, link: outside.at(-1) ?? dir };
}

/** Returns the innermost of the folders that lead to a directory or to one above it. The path of the directory has no links. */
export function realOwnerOf(realDir: string, folders: readonly string[]): string | undefined {
  return ancestors(realDir)
    .map((at) => folders.find((folder) => realPath(folder) === at))
    .find((folder) => folder !== undefined);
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

/**
 * Returns where links lead, undefined when nothing is there, or null when that cannot
 * be found out, although a program may start there. The system answers it: the
 * realpathSync of the Node.js in VS Code goes wrong when a link has ".." after another.
 */
export function targetOf(dir: string): string | undefined | null {
  try {
    return realpathSync.native(dir);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === 'ENOENT' || code === 'ENOTDIR' ? undefined : null;
  }
}

/** Returns where links lead, or where a directory would be that is created there. */
export function placeOf(dir: string): string {
  const parent = path.dirname(dir);
  return targetOf(dir) ?? (parent === dir ? dir : path.join(placeOf(parent), path.basename(dir)));
}

/**
 * Returns the target of a directory as golyze has to get it to trust it. golyze compares
 * paths with the names in the case in which they are written, not in that of the disk.
 */
export function writtenTarget(dir: string, target: string): string {
  try {
    const written = realpathSync(dir);
    return targetOf(written) === target ? written : target;
  } catch {
    return target;
  }
}

function realPath(dir: string): string | undefined {
  return targetOf(dir) ?? undefined;
}

function moduleRoot(dir: string): string | undefined {
  return ancestors(dir).find((at) => isFile(path.join(at, 'go.mod')));
}

/** Returns dir and all directories above it, the nearest first. */
function ancestors(dir: string): string[] {
  const parent = path.dirname(dir);
  return parent === dir ? [dir] : [dir, ...ancestors(parent)];
}

/** Tells whether a path is dir or lies below it. */
function isIn(dir: string, at: string): boolean {
  return ancestors(at).includes(dir);
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}
