import * as vscode from 'vscode';

/**
 * Returns a message that VS Code shows as it is written. It would make a link of
 * `[a](file:b)`, also when that is in the name of a folder, and show only the `a`.
 * The invisible character between the brackets keeps it from that: a message has
 * no way to escape them.
 */
export function asText(message: string): string {
  return message.replaceAll('](', ']\u200b(');
}

export function showError(message: string, ...buttons: string[]): Thenable<string | undefined> {
  return vscode.window.showErrorMessage(asText(message), ...buttons);
}

export function showWarning(message: string, ...buttons: string[]): Thenable<string | undefined> {
  return vscode.window.showWarningMessage(asText(message), ...buttons);
}

export function showInformation(message: string, ...buttons: string[]): Thenable<string | undefined> {
  return vscode.window.showInformationMessage(asText(message), ...buttons);
}
