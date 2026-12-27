import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { recorded, type Start } from '../harness/golyze';
import { Window } from './window';

/** The golyze that the tests run. */
export function golyze(): string {
  const { GOLYZE_BINARY: binary } = process.env;
  if (!binary) {
    throw new Error('GOLYZE_BINARY names no golyze');
  }
  return binary;
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Polls until condition holds, and returns whether it did in time. */
export async function holds(condition: () => boolean, ms = 5000): Promise<boolean> {
  for (const deadline = Date.now() + ms; !condition(); await sleep(5)) {
    if (Date.now() > deadline) {
      return false;
    }
  }
  return true;
}

/** The directories, programs and windows of a test. */
export class Sandbox {
  // golyze sees where links lead, and the temporary directory of macOS is one.
  readonly dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'gz-')));
  private readonly notes = path.join(this.dir, 'starts');
  private readonly windows: Window[] = [];

  at(...parts: string[]): string {
    return path.join(this.dir, ...parts);
  }

  /** Writes a module that golyze is configured for, and returns its directory. */
  module(...parts: string[]): string {
    const dir = this.at(...parts);
    this.package(...parts);
    writeFileSync(path.join(dir, 'go.mod'), 'module example.com/a\n\ngo 1.24\n');
    writeFileSync(path.join(dir, '.golyze.yaml'), 'extends:\n  - golyze:recommended\n');
    return dir;
  }

  /** Writes a directory with a Go file. */
  package(...parts: string[]): string {
    const dir = this.at(...parts);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'a.go'), 'package a\n');
    return dir;
  }

  /**
   * Writes a program for golyze.path that notes each start. It runs `check` for
   * `lsp --help` and `serve` for `lsp`, in which "$GOLYZE" is the real golyze.
   */
  program({ check = 'exec "$GOLYZE" "$@"', serve = 'exec "$GOLYZE" lsp' }: { check?: string; serve?: string }): string {
    const dir = mkdtempSync(this.at('bin-'));
    const file = path.join(dir, 'golyze');
    const note = `printf '%s\\000%s\\000%s\\000%s\\000\\n' "$$" "$0" "$(pwd -P)" "$*" >> '${this.notes}'`;
    const script = `#!/bin/sh\nGOLYZE='${golyze()}'\ncd "$PWD"\n${note}\nif [ "$2" ]; then\n${check}\nelse\n${serve}\nfi\n`;
    writeFileSync(file, script, { mode: 0o755 });
    return file;
  }

  /** The starts of the programs, with the directory where links lead. */
  starts(): Start[] {
    return recorded(this.notes);
  }

  servers(): Start[] {
    return this.starts().filter(({ args }) => args === 'lsp');
  }

  open(folders: string[], golyzePath: string): Window {
    const window = new Window(folders, { home: this.at('home') });
    this.windows.push(window);
    window.setPath(golyzePath);
    return window;
  }

  /** Closes the windows, and ends and removes what is left. */
  async end(): Promise<void> {
    await Promise.all(this.windows.map((window) => window.close()));
    for (const { pid } of this.starts()) {
      if (isRunning(pid)) {
        process.kill(pid, 'SIGKILL');
      }
    }
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
