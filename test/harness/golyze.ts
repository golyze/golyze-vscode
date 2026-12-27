import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** The last release without `golyze lsp`. */
const withoutServer = 'v0.0.3';

/** The first release with it, the oldest that the extension takes. */
const oldest = 'v0.0.4';

export interface Binaries {
  /** What GOLYZE_BINARY names, else the latest release. */
  current: string;
  withoutServer: string;
  oldest: string;
}

/** Returns what GOLYZE_BINARY names, else the latest release, which it puts into dir. */
export async function latestGolyze(dir: string): Promise<string> {
  return process.env.GOLYZE_BINARY || (await download('latest/download', dir));
}

/** Puts the binaries that the tests run into dir. */
export async function golyzeBinaries(dir: string): Promise<Binaries> {
  return {
    current: await latestGolyze(path.join(dir, 'current')),
    withoutServer: await download(`download/${withoutServer}`, path.join(dir, withoutServer)),
    oldest: await download(`download/${oldest}`, path.join(dir, oldest)),
  };
}

async function download(release: string, dir: string): Promise<string> {
  const arch = process.arch === 'x64' ? 'amd64' : process.arch;
  const url = `https://github.com/golyze/golyze/releases/${release}/golyze_${process.platform}_${arch}.tar.gz`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url}: ${response.status} ${response.statusText}`);
  }
  mkdirSync(dir, { recursive: true });
  const archive = path.join(dir, 'golyze.tar.gz');
  writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
  execFileSync('tar', ['-xzf', archive, '-C', dir, 'golyze']);
  return path.join(dir, 'golyze');
}

/** One start of a golyze that recorder has made. */
export interface Start {
  pid: number;
  /** The recorder, as it was called. */
  file: string;
  cwd: string;
  args: string;
}

/** Writes a program that notes each of its starts in log and becomes binary. */
export function recorder(file: string, binary: string, log: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const script = `#!/bin/sh\nprintf '%s\\000%s\\000%s\\000%s\\000\\n' "$$" "$0" "$PWD" "$*" >> '${log}'\nexec '${binary}' "$@"\n`;
  writeFileSync(file, script);
  chmodSync(file, 0o755);
}

export function recorded(log: string): Start[] {
  if (!existsSync(log)) {
    return [];
  }
  // A path can have any other character, also a line break.
  const records = readFileSync(log, 'utf8').split('\0\n').slice(0, -1);
  return records.map((record) => {
    const [pid, file, cwd, args] = record.split('\0');
    return { pid: Number(pid), file, cwd, args };
  });
}
