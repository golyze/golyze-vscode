import * as vscode from 'vscode';

/** What the extension has shown since record() was called. */
export const messages: string[] = [];

let answer: { button: string; when: Promise<void> } | undefined;

/** Answers the next message with this button with it, once `when` is done. Others are dismissed. */
export function answerNext(button: string, when = Promise.resolve()): void {
  answer = { button, when };
}

/**
 * Notes the messages of the extension in place of showing them. The tests share
 * its vscode module, since VS Code hands out one for all files below the
 * directory of an extension. That is not so for an installed one.
 */
export function record(): void {
  const show = (message: string, ...items: unknown[]): Promise<unknown> => {
    messages.push(message);
    if (answer === undefined || !items.includes(answer.button)) {
      return Promise.resolve(undefined);
    }
    const { button, when } = answer;
    answer = undefined;
    return when.then(() => button);
  };
  Object.assign(vscode.window, {
    showErrorMessage: show,
    showWarningMessage: show,
    showInformationMessage: show,
  });
}
