import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { recorded, type Start } from '../harness/golyze';
import { Window } from './window';

/** golyze has one finding in this file with this configuration. */
export const source = 'package a\n\nvar V interface{}\n';
export const configuration = 'extends:\n  - golyze:recommended\nrules:\n  modernize/any: warning\n';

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

function parentOf(pid: number): number | undefined {
  const { stdout } = spawnSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' });
  return stdout.trim() === '' ? undefined : Number(stdout);
}

/**
 * Polls until condition holds, and returns whether it did in time. The time is long
 * since golyze is the real one: on a busy machine, a check took 9 seconds.
 */
export async function holds(condition: () => boolean, ms = 20_000): Promise<boolean> {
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
    writeFileSync(path.join(dir, '.golyze.yaml'), configuration);
    return dir;
  }

  /** Writes a directory with a Go file. */
  package(...parts: string[]): string {
    const dir = this.at(...parts);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'a.go'), source);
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

  /** Kills the servers that run. */
  crash(): void {
    this.servers()
      .filter(({ pid }) => isRunning(pid))
      .forEach(({ pid }) => process.kill(pid, 'SIGKILL'));
  }

  open(folders: string[], golyzePath: string): Window {
    const window = new Window(folders, { home: this.at('home') });
    this.windows.push(window);
    window.setPath(golyzePath);
    return window;
  }

  /** What has happened, for a failure that does not come again when it is looked at. */
  story(): string {
    const logs = this.windows.map(({ log, logTimes }) => log.map((line, i) => `${logTimes[i]} ${line}`).join('\n'));
    const starts = this.starts().map(
      ({ pid, cwd, args }) => `${pid} golyze ${args} in ${cwd}${isRunning(pid) ? ', runs' : ''}`,
    );
    return [`At ${Math.round(performance.now())}, the log:`, ...logs, 'The starts:', ...starts].join('\n');
  }

  /** Closes the windows, and ends and removes what is left. */
  async end(): Promise<void> {
    await Promise.all(this.windows.map((window) => window.close()));
    for (const { pid } of this.starts()) {
      // Another program can have the number by now.
      if (isRunning(pid) && parentOf(pid) === process.pid) {
        process.kill(pid, 'SIGKILL');
      }
    }
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
