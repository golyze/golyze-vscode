// The findings and fixes in VS Code are those of golyze run.
import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import { expected, issues, replace, shown, sources, waitForParity } from '../compare';
import { open, waitFor } from '../extension';
import { findings, folder } from '../golyze';

/**
 * Returns the quick fixes of a finding once one has the title. A fix is missing
 * until the check of the last save is done.
 */
async function quickFixes(
  document: vscode.TextDocument,
  finding: vscode.Diagnostic,
  title: string,
): Promise<vscode.CodeAction[]> {
  let actions: vscode.CodeAction[] = [];
  await waitFor(async () => {
    try {
      actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
        'vscode.executeCodeActionProvider',
        document.uri,
        finding.range,
        vscode.CodeActionKind.QuickFix.value,
        10,
      );
    } catch (error) {
      // VS Code cancels the request when a provider is registered meanwhile,
      // as it does itself some seconds after a window opens.
      if (!(error instanceof Error && error.name === 'Canceled')) {
        throw error;
      }
    }
    return actions.some((one) => one.title.startsWith(title));
  }, `the quick fix ${title}`);
  return actions;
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
    // The extension does not turn on the fixes on save.
    const onSave = vscode.workspace.getConfiguration('editor', folder().uri).get('codeActionsOnSave');
    assert.ok(!JSON.stringify(onSave).includes('golyze'));
    // What the fixture is there to compare.
    const all = issues();
    assert.ok(
      all.some((issue) => issue.Level === 'shadow'),
      'no finding at shadow',
    );
    assert.ok(
      all.some((issue) => !issue.End),
      'no finding without an end',
    );
    assert.ok(
      all.some((issue) => issue.End && issue.End.Line > issue.Pos.Line),
      'no finding over several lines',
    );
    const list = expected();
    assert.ok(
      list.some((finding) => finding.severity === 'warning'),
      'no warning',
    );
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
    const title = 'Fix modernize/slicessort';
    const actions = await quickFixes(document, finding, title);
    const action = actions.find((one) => one.title.startsWith(title));
    assert.ok(action?.edit);
    assert.ok(await vscode.workspace.applyEdit(action.edit));
    assert.ok(document.getText().includes('slices.Sort(names)'), document.getText());
    assert.ok(document.getText().includes('"slices"') && !document.getText().includes('"sort"'), document.getText());
    assert.ok(await document.save());
    await waitForParity();
  });

  test('a quick fix adds a comment, and the text typed next is its reason', async () => {
    const document = await open(path.join('greet', 'greet.go'));
    const editor = vscode.window.activeTextEditor;
    // It has no fix, so the comment is the only quick fix.
    const finding = findings(document.uri).find((one) => one.code === 'govet/printf');
    assert.ok(editor && finding);
    editor.selection = new vscode.Selection(finding.range.start, finding.range.start);
    const title = 'Add //golyze:ignore govet/printf';
    const actions = await quickFixes(document, finding, title);
    assert.deepEqual(
      actions.map((one) => one.title),
      [title],
    );

    // Only the command of the menu puts the cursor into the edit, applyEdit does not.
    const kind = vscode.CodeActionKind.QuickFix.value;
    await vscode.commands.executeCommand('editor.action.codeAction', { kind, apply: 'first' });
    await waitFor(() => document.getText().includes('//golyze:ignore'), 'the comment');
    await vscode.commands.executeCommand('type', { text: 'shows the mistake' });
    const line = document.lineAt(finding.range.start.line).text;
    assert.equal(line, '\tfmt.Printf("%d\\n", "one") //golyze:ignore govet/printf shows the mistake');

    assert.ok(await document.save());
    await waitFor(
      () => !findings(document.uri).some((one) => one.code === 'govet/printf'),
      'the removal of the finding',
    );
    await waitForParity();
  });
});
