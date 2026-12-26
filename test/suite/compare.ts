// What VS Code shows, next to what golyze run says.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import { files, findings, folder } from './golyze';

interface Finding {
  file: string;
  line: number;
  character: number;
  endLine: number;
  endCharacter: number;
  severity: string;
  code: string;
  message: string;
}

interface Issue {
  Rule: string;
  Level: string;
  Text: string;
  Pos: { Filename: string; Line: number; Column: number };
  End?: { Line: number; Column: number };
}

export const sources = ['main.go', path.join('greet', 'greet.go')];

export function golyzeRun(dir: string, ...flags: string[]): string {
  const result = spawnSync(files.current, ['run', '--no-cache', ...flags], { cwd: dir, encoding: 'utf8' });
  // 1 says that there are findings.
  assert.ok(result.status === 0 || result.status === 1, `golyze run exited with ${result.status}: ${result.stderr}`);
  return result.stdout;
}

export function issues(): Issue[] {
  return (JSON.parse(golyzeRun(folder().uri.fsPath, '--format', 'json')) as { Issues: Issue[] }).Issues;
}

/**
 * What VS Code has to show for the saved files: the findings of golyze run,
 * placed as docs/cli.md of golyze says for golyze lsp. Its columns count bytes
 * and those of VS Code UTF-16 code units, like the length of a string.
 */
export function expected(): Finding[] {
  const hidden = ['golyze/typecheck', 'golyze/syntax'];
  return sorted(
    issues()
      .filter((issue) => issue.Level !== 'shadow' && !hidden.includes(issue.Rule))
      .map(({ Rule, Level, Text, Pos, End }) => {
        const line = Buffer.from(readFileSync(Pos.Filename, 'utf8').split('\n')[Pos.Line - 1]);
        const units = (bytes: number) => line.subarray(0, bytes).toString().length;
        const character = units(Pos.Column - 1);
        let end = 0;
        if (End && End.Line > Pos.Line) {
          end = line.toString().length;
        } else if (End) {
          end = units(End.Column - 1);
        }
        if (end <= character) {
          // Without an end, the name or number at the start.
          const word = /^(?:[\p{L}\p{Nd}_]+|.)/u.exec(line.toString().slice(character));
          end = character + (word?.[0].length ?? 0);
        }
        return {
          file: path.relative(folder().uri.fsPath, Pos.Filename),
          line: Pos.Line - 1,
          character,
          endLine: Pos.Line - 1,
          endCharacter: end,
          severity: Level,
          code: Rule,
          message: Text,
        };
      }),
  );
}

/** The findings of golyze that VS Code has, in any file. */
export function shown(): Finding[] {
  return sorted(
    vscode.languages.getDiagnostics().flatMap(([uri]) =>
      findings(uri).map((finding) => ({
        file: path.relative(folder().uri.fsPath, uri.fsPath),
        line: finding.range.start.line,
        character: finding.range.start.character,
        endLine: finding.range.end.line,
        endCharacter: finding.range.end.character,
        severity: vscode.DiagnosticSeverity[finding.severity].toLowerCase(),
        code: typeof finding.code === 'string' ? finding.code : JSON.stringify(finding.code),
        message: finding.message,
      })),
    ),
  );
}

function sorted(list: Finding[]): Finding[] {
  const key = (f: Finding) => JSON.stringify([f.file, f.line, f.character, f.code]);
  return list.sort((a, b) => key(a).localeCompare(key(b)));
}

export async function waitForParity(): Promise<void> {
  const want = expected();
  const deadline = Date.now() + 30_000;
  while (!isDeepStrictEqual(shown(), want) && Date.now() < deadline) {
    await sleep(100);
  }
  assert.deepEqual(shown(), want);
}

/** Replaces the first occurrence of a text in a document, without saving it. */
export async function replace(document: vscode.TextDocument, from: string, to: string): Promise<void> {
  const at = document.getText().indexOf(from);
  assert.ok(at >= 0, `no ${from} in ${document.uri.fsPath}`);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(document.positionAt(at), document.positionAt(at + from.length)), to);
  assert.ok(await vscode.workspace.applyEdit(edit));
}
