// The findings and fixes in VS Code are those of golyze run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import { open, waitFor } from '../extension';
import { files, findings, folder } from '../golyze';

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

const sources = ['main.go', path.join('greet', 'greet.go')];

function golyzeRun(dir: string, ...flags: string[]): string {
  const result = spawnSync(files.current, ['run', '--no-cache', ...flags], { cwd: dir, encoding: 'utf8' });
  // 1 says that there are findings.
  assert.ok(result.status === 0 || result.status === 1, `golyze run exited with ${result.status}: ${result.stderr}`);
  return result.stdout;
}

function issues(): Issue[] {
  return (JSON.parse(golyzeRun(folder().uri.fsPath, '--format', 'json')) as { Issues: Issue[] }).Issues;
}

/**
 * What VS Code has to show for the saved files: the findings of golyze run,
 * placed as docs/cli.md of golyze says for golyze lsp. Its columns count bytes
 * and those of VS Code UTF-16 code units, like the length of a string.
 */
function expected(): Finding[] {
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
function shown(): Finding[] {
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

async function waitForParity(): Promise<void> {
  const want = expected();
  const deadline = Date.now() + 30_000;
  while (!isDeepStrictEqual(shown(), want) && Date.now() < deadline) {
    await sleep(100);
  }
  assert.deepEqual(shown(), want);
}

/** Replaces the first occurrence of a text in a document, without saving it. */
async function replace(document: vscode.TextDocument, from: string, to: string): Promise<void> {
  const at = document.getText().indexOf(from);
  assert.ok(at >= 0, `no ${from} in ${document.uri.fsPath}`);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(document.positionAt(at), document.positionAt(at + from.length)), to);
  assert.ok(await vscode.workspace.applyEdit(edit));
}

suite('parity with golyze run', () => {
  const originals = new Map<string, string>();

  suiteSetup(async () => {
    for (const file of sources) {
      originals.set(file, (await open(file)).getText());
    }
  });

  setup(async () => {
    for (const [file, text] of originals) {
      const document = await open(file);
      if (document.getText() !== text) {
        await replace(document, document.getText(), text);
        assert.ok(await document.save());
      }
    }
    await waitForParity();
  });

  test('of the saved files', () => {
    // What the fixture is there to compare.
    const all = issues();
    assert.ok(all.some((issue) => issue.Level === 'shadow'), 'no finding at shadow');
    assert.ok(all.some((issue) => !issue.End), 'no finding without an end');
    assert.ok(all.some((issue) => issue.End && issue.End.Line > issue.Pos.Line), 'no finding over several lines');
    const list = expected();
    assert.ok(list.some((finding) => finding.severity === 'warning'), 'no warning');
    // "/* 😀 é */ " after a tab is 12 code units and 15 bytes.
    const assign = list.find((finding) => finding.code === 'govet/assign');
    assert.deepEqual([assign?.character, assign?.endCharacter], [12, 19]);
  });

  test('after an edit and a save', async () => {
    const document = await open(path.join('greet', 'greet.go'));
    await replace(document, '"one"', '1');
    await replace(document, 'return false', 'name = name\n\treturn false');
    assert.ok(await document.save());
    const codes = () => shown().map((finding) => finding.code);
    await waitFor(() => !codes().includes('govet/printf'), 'the removal of a finding');
    await waitForParity();
    assert.equal(codes().filter((code) => code === 'govet/assign').length, 2);
  });

  test('a finding in unsaved text', async () => {
    const main = await open('main.go');
    await replace(main, 'names := []string', '/* 🎉 */ message = message\n\tnames := []string');
    // golyze checks on a save, here of another file, with the unsaved text.
    const other = await open(path.join('greet', 'greet.go'));
    await replace(other, '// Greeting greets.', '// Greeting greets someone.');
    assert.ok(await other.save());
    const unsaved = () =>
      shown().find((finding) => finding.file === 'main.go' && finding.line === 13 && finding.code === 'govet/assign');
    await waitFor(() => unsaved() !== undefined, 'a finding in unsaved text');
    assert.equal(unsaved()?.character, 10);
    assert.ok(main.isDirty);
    assert.ok(await main.save());
    await waitForParity();
  });

  test('a quick fix also changes the imports', async () => {
    const document = await open('main.go');
    const finding = findings(document.uri).find((one) => one.code === 'modernize/slicessort');
    assert.ok(finding);
    // There is none until the check of the last save is done.
    let action: vscode.CodeAction | undefined;
    await waitFor(async () => {
      const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
        'vscode.executeCodeActionProvider',
        document.uri,
        finding.range,
        vscode.CodeActionKind.QuickFix.value,
        10,
      );
      action = actions.find((one) => one.title.startsWith('Fix modernize/slicessort') && one.edit);
      return action !== undefined;
    }, 'a quick fix');
    assert.ok(action?.edit);
    assert.ok(await vscode.workspace.applyEdit(action.edit));
    assert.ok(document.getText().includes('slices.Sort(names)'), document.getText());
    assert.ok(document.getText().includes('"slices"') && !document.getText().includes('"sort"'), document.getText());
    assert.ok(await document.save());
    await waitForParity();
  });

  test('a save with source.fixAll.golyze applies the safe fixes', async () => {
    const config = vscode.workspace.getConfiguration('editor', folder().uri);
    // The extension does not turn it on.
    assert.ok(!JSON.stringify(config.get('codeActionsOnSave')).includes('golyze'));
    const document = await open('main.go');
    await replace(document, 'type point', '// A point.\ntype point');

    // golyze run --fix on a copy says what the save has to leave.
    const copy = path.join(files.dir, 'fixed');
    cpSync(folder().uri.fsPath, copy, { recursive: true });
    writeFileSync(path.join(copy, 'main.go'), document.getText());
    golyzeRun(copy, '--fix');
    const fixed = readFileSync(path.join(copy, 'main.go'), 'utf8');
    assert.ok(fixed.includes('slices.Sort(names)') && fixed.includes('message = message'), fixed);

    await config.update(
      'codeActionsOnSave',
      { 'source.fixAll.golyze': 'explicit' },
      vscode.ConfigurationTarget.Workspace,
    );
    try {
      // VS Code can cancel a save that follows a change of its settings at
      // once, and the document then stays unsaved.
      await waitFor(async () => await document.save(), 'the save');
      assert.equal(document.getText(), fixed);
      assert.equal(readFileSync(document.uri.fsPath, 'utf8'), fixed);
    } finally {
      await config.update('codeActionsOnSave', undefined, vscode.ConfigurationTarget.Workspace);
    }
    await waitForParity();
  });
});
