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
function escaped(text: string): string {
  return text.replace(unseen, escape);
}

/** The replaced backslash is one that would make a name look like it has an escape. */
function inQuotes(text: string): string {
  return `"${text.replace(/"|\\(?=u\{)/g, escape)}"`;
}

/**
 * A text for the user, as the log has it and as a message shows it. It is made of
 * the literals of this source and of parts that say where they come from, so that
 * no name, path or output of a program gets into a message as it is.
 */
export class Text {
  private constructor(
    readonly logged: string,
    private readonly written: string,
  ) {}

  /**
   * What VS Code is given. It would make a link of `[a](file:b)`, also when that is
   * in the name of a folder, and show only the `a`. The invisible character between
   * the brackets keeps it from that: a message has no way to escape them.
   */
  get shown(): string {
    return escaped(this.written).replaceAll('](', ']\u200b(');
  }

  /** A name or path, in quotes when it could look like two, or like it has an escape. */
  static name(name: string): Text {
    return new Text(name, /[,"]|\\u\{/.test(name) ? inQuotes(name) : name);
  }

  /** A name or path in quotes. */
  static quoted(name: string): Text {
    return new Text(name, inQuotes(name));
  }

  /** What a program or the client says, on one line. Line breaks in the path of the folder become escapes. */
  static from(output: string, dir: string): Text {
    const line = output
      .replaceAll(dir, () => escaped(dir))
      .trim()
      .replace(/\s*[\r\n]\s*/g, ' ');
    return new Text(output, line);
  }

  static join(texts: readonly Text[], separator: ', ' | ' '): Text {
    return new Text(
      texts.map(({ logged }) => logged).join(separator),
      texts.map(({ written }) => written).join(separator),
    );
  }

  static of(this: void, strings: TemplateStringsArray, ...parts: Text[]): Text {
    return new Text(
      String.raw({ raw: strings }, ...parts.map(({ logged }) => logged)),
      String.raw({ raw: strings }, ...parts.map(({ written }) => written)),
    );
  }
}

export const text = Text.of;

export function showError(message: Text, ...buttons: string[]): Thenable<string | undefined> {
  return vscode.window.showErrorMessage(message.shown, ...buttons);
}

export function showWarning(message: Text, ...buttons: string[]): Thenable<string | undefined> {
  return vscode.window.showWarningMessage(message.shown, ...buttons);
}

export function showInformation(message: Text, ...buttons: string[]): Thenable<string | undefined> {
  return vscode.window.showInformationMessage(message.shown, ...buttons);
}
