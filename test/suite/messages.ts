import * as vscode from 'vscode';

/** What the extension has shown since record() was called. */
export const messages: string[] = [];

/** The next message with this button is answered with it. */
let answer: string | undefined;

export function answerNext(button: string): void {
  answer = button;
}

/**
 * Notes the messages of the extension in place of showing them. The tests share
 * its vscode module, since VS Code hands out one for all files below the
 * directory of an extension. That is not so for an installed one.
 */
export function record(): void {
  const show = (message: string, ...items: unknown[]): Promise<unknown> => {
    messages.push(message);
    const chosen = items.find((item) => item === answer);
    if (chosen !== undefined) {
      answer = undefined;
    }
    return Promise.resolve(chosen);
  };
  Object.assign(vscode.window, {
    showErrorMessage: show,
    showWarningMessage: show,
    showInformationMessage: show,
  });
}
