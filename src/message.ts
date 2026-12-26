import * as vscode from 'vscode';

/**
 * What a message does not show, or shows as something else: characters without a
 * width, those that turn around the text after them, and line breaks and repeated
 * spaces, which VS Code shows as one space.
 */
const unseen = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\uFFFC]|(?<= ) /gu;

function escape(character: string): string {
  return `\\u{${character.codePointAt(0)!.toString(16).toUpperCase()}}`;
}

/** Writes the characters that nobody would see as escapes, such as \u{202E}. */
export function escaped(text: string): string {
  return text.replace(unseen, escape);
}

/**
 * Puts a name or path in quotes, so that one with a comma does not look like two.
 * The replaced backslash is one that would make the name look like it has an escape.
 */
export function quoted(text: string): string {
  return `"${text.replace(/"|\\(?=u\{)/g, escape)}"`;
}

/** Puts a name or path in quotes only when it could look like two, or like it has an escape. */
export function quotedIfNeeded(text: string): string {
  return /[,"]|\\u\{/.test(text) ? quoted(text) : text;
}

/** Joins the lines of a text from golyze or the client. Line breaks in the path of the folder become escapes. */
export function onOneLine(text: string, dir: string): string {
  return text
    .replaceAll(dir, () => escaped(dir))
    .trim()
    .replace(/\s*[\r\n]\s*/g, ' ');
}

/**
 * Returns a message that VS Code shows as it is written. It would make a link of
 * `[a](file:b)`, also when that is in the name of a folder, and show only the `a`.
 * The invisible character between the brackets keeps it from that: a message has
 * no way to escape them.
 */
export function asText(message: string): string {
  return escaped(message).replaceAll('](', ']\u200b(');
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
