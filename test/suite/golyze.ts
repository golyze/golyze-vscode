import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { recorded, recorder, type Start } from '../harness/golyze';
import type { TestFiles } from '../harness/vscode';
import { waitFor } from './extension';

export const files = JSON.parse(process.env.GOLYZE_TEST_FILES ?? '{}') as TestFiles;

/** The golyze on the PATH. */
export const onPath = path.join(files.dir, 'path', 'golyze');

/** The folder that is open. */
export function folder(): vscode.WorkspaceFolder {
  const first = vscode.workspace.workspaceFolders?.[0];
  assert.ok(first, 'no folder is open');
  return first;
}

/** Writes a golyze that notes its starts. */
export function install(file: string, binary = files.current): string {
  recorder(file, binary, files.log);
  return file;
}

/** The starts of golyze, also those that only ask whether it has a server. */
export function starts(): Start[] {
  return recorded(files.log);
}

export function serverStarts(): Start[] {
  return starts().filter((start) => start.args === 'lsp');
}

/** What the output channel of the extension has. */
export function log(): string {
  const logs = path.join(files.dir, 'user', 'logs');
  return readdirSync(logs, { recursive: true, encoding: 'utf8' })
    .filter((file) => path.basename(file) === 'golyze.log')
    .map((file) => readFileSync(path.join(logs, file), 'utf8'))
    .join('');
}

export function setPath(value: string | undefined): Thenable<void> {
  return vscode.workspace
    .getConfiguration('golyze', folder().uri)
    .update('path', value, vscode.ConfigurationTarget.Workspace);
}

export function findings(uri: vscode.Uri): vscode.Diagnostic[] {
  return vscode.languages.getDiagnostics(uri).filter((finding) => finding.source === 'golyze');
}

/** Waits for the finding of a file of the fixture, and fails when it is shown twice. */
export async function waitForFinding(uri: vscode.Uri): Promise<void> {
  await waitFor(() => findings(uri).length > 0, `a finding in ${uri.fsPath}`);
  const codes = findings(uri).map((finding) => finding.code);
  assert.deepEqual(codes, ['govet/assign']);
}

/** Waits until a server was started after the first `before` ones, and returns it. */
export async function waitForServer(before: number): Promise<Start> {
  await waitFor(() => serverStarts().length > before, 'the start of a server');
  return serverStarts()[before];
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The processes of golyze that run a server or a check for one of this window. */
export function processes(): number[] {
  const servers = new Set(serverStarts().map((start) => start.pid));
  const all = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' });
  return all
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([pid, parent]) => servers.has(pid) || servers.has(parent))
    .map(([pid]) => pid);
}
