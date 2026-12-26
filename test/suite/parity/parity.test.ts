// The findings and fixes in VS Code are those of golyze run.
import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import { expected, issues, replace, shown, sources, waitForParity } from '../compare';
import { open, waitFor } from '../extension';
import { findings, folder } from '../golyze';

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
});
