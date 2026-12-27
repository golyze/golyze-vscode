import { type ChildProcess, execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { Text, text } from './message';

/** How long the output of a program that has ended may still be read. */
const drain = 1000;

/**
 * Closes the output of a program soon after it has ended. A process that it left
 * in the background holds the pipes open, and neither execFile nor the language
 * client learns of the end before they close.
 */
export function closeAfterExit(child: ChildProcess): void {
  child.once('exit', () => {
    const late = setTimeout(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, drain);
    child.once('close', () => clearTimeout(late));
  });
}

/** Why there is no golyze to run, as a message for the user. */
export class Unusable extends Error {
  constructor(readonly text: Text) {
    super(text.logged);
  }
}

/** Decides about the start of a program that looks whether it can be used. */
export interface Permit {
  signal: AbortSignal;
  /** Asked right before the start. */
  mayStart: () => boolean;
}

/**
 * Returns the path of the golyze for a folder: the one that golyze.path names,
 * else the one on the PATH. It has run `golyze lsp --help` there. Throws
 * Unusable when there is none, and never takes the PATH for a golyze.path that
 * cannot be used.
 */
export async function findBinary(folder: vscode.WorkspaceFolder, permit: Permit): Promise<string> {
  const cwd = folder.uri.fsPath;
  const value = vscode.workspace.getConfiguration('golyze', folder.uri).get<unknown>('path');
  if (value === undefined || value === '') {
    const binary = await onPath('golyze');
    if (binary === undefined) {
      throw new Unusable(text`There is no golyze on the PATH. Install it, or set golyze.path.`);
    }
    const reason = await whyNot(binary, cwd, permit);
    if (reason !== undefined) {
      throw new Unusable(
        text`The golyze on the PATH, ${Text.name(binary)}, cannot be used: ${Text.from(reason, cwd)}.`,
      );
    }
    return binary;
  }
  const { binary, reason } =
    typeof value === 'string' ? expand(value, cwd) : { binary: JSON.stringify(value), reason: 'it is not a string' };
  const problem = reason ?? (await whyNot(binary, cwd, permit));
  if (problem !== undefined) {
    // Naming the folder here would give each one a text of its own, and the message
    // that joins those of several folders would be cut off.
    throw new Unusable(
      text`golyze.path cannot be used. Value: ${Text.from(JSON.stringify(value), cwd)}. Path: ${Text.name(binary)}. Reason: ${Text.from(problem, cwd)}. It has to be an absolute path, or become one after ~/ at the start, \${userHome} and \${workspaceFolder} are replaced.`,
    );
  }
  return binary;
}

type Expanded = { binary: string; reason?: undefined } | { binary: string; reason: string };

function expand(value: string, folder: string): Expanded {
  const binary = value.replace(/^~(?=\/)|\$\{userHome\}|\$\{workspaceFolder\}/g, (name) =>
    name === '${workspaceFolder}' ? folder : homedir(),
  );
  const unknown = /\$\{(?!userHome\}|workspaceFolder\})[^}]*\}/.exec(value);
  if (unknown) {
    return { binary, reason: `golyze does not replace ${unknown[0]}` };
  }
  return path.isAbsolute(binary) ? { binary } : { binary, reason: 'it is not an absolute path' };
}

/**
 * Looks a program up as a shell does, but skips the relative directories of the
 * PATH, which would name one in the workspace.
 */
async function onPath(name: string): Promise<string | undefined> {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const file = path.join(dir, name);
    if (path.isAbsolute(dir) && (await notExecutable(file)) === undefined) {
      return file;
    }
  }
  return undefined;
}

async function notExecutable(file: string): Promise<string | undefined> {
  try {
    if (!(await stat(file)).isFile()) {
      return 'it is not a file';
    }
    await access(file, constants.X_OK);
    return undefined;
  } catch (error) {
    switch ((error as NodeJS.ErrnoException).code) {
      case 'ENOENT':
      case 'ENOTDIR':
        return 'there is no such file';
      case 'EACCES':
        return 'it is not executable';
    }
    return (error as Error).message;
  }
}

/** Returns the first line of a text. A line break in the path of the folder does not end it. */
function firstLine(text: string, dir: string): string {
  const end = text.replaceAll(dir, (path) => ' '.repeat(path.length)).indexOf('\n');
  return end < 0 ? text : text.slice(0, end);
}

/** Returns why a binary cannot serve the folder, or undefined when it can. */
async function whyNot(binary: string, cwd: string, { signal, mayStart }: Permit): Promise<string | undefined> {
  const reason = await notExecutable(binary);
  if (reason !== undefined) {
    return reason;
  }
  signal.throwIfAborted();
  const permitted = mayStart();
  // A folder that leads elsewhere by now has ended this start.
  signal.throwIfAborted();
  if (!permitted) {
    throw new Unusable(text`It cannot be found out where the links in the path of the folder lead.`);
  }
  return new Promise((resolve, reject) => {
    const child = execFile(binary, ['lsp', '--help'], { cwd, signal }, (error, _stdout, stderr) => {
      if (signal.aborted) {
        // The signal sends SIGTERM, whatever killSignal says. A program that ignores
        // it would stay, also when the window has closed.
        child.kill('SIGKILL');
        reject(signal.reason as Error);
      } else if (!error || (error.code === 2 && /^usage: golyze lsp$/m.test(stderr))) {
        // v0.0.4 exits with 2 after the usage, so the exit code alone would refuse it.
        resolve(undefined);
      } else if (stderr.includes('unknown command "lsp"')) {
        resolve('it has no `golyze lsp`, which came with v0.0.4');
      } else {
        resolve(`\`golyze lsp --help\` failed there: ${(firstLine(stderr.trim(), cwd) || error.message).trim()}`);
      }
    });
    child.stdin?.end();
    closeAfterExit(child);
  });
}
