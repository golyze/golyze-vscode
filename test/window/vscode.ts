// The parts of the VS Code API that the extension and vscode-languageclient use,
// made of plain objects.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { URI } from 'vscode-uri';
import { root } from '../harness/vscode';

type Listener = (event: unknown) => void;

export class Disposable {
  constructor(private callback?: () => void) {}
  static from(...all: { dispose(): unknown }[]): Disposable {
    return new Disposable(() => all.forEach((each) => each.dispose()));
  }
  dispose(): void {
    const { callback } = this;
    this.callback = undefined;
    callback?.();
  }
}

export class EventEmitter {
  private readonly listeners = new Set<Listener>();
  readonly event = (listener: Listener, self?: unknown, disposables?: Disposable[]): Disposable => {
    const bound: Listener = (event) => listener.call(self, event);
    this.listeners.add(bound);
    const disposable = new Disposable(() => this.listeners.delete(bound));
    disposables?.push(disposable);
    return disposable;
  };
  fire(event?: unknown): void {
    [...this.listeners].forEach((listener) => listener(event));
  }
  dispose(): void {
    this.listeners.clear();
  }
}

class Position {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
}

export class Range {
  readonly start: Position;
  readonly end: Position;
  constructor(...lines: [startLine: number, startCharacter: number, endLine: number, endCharacter: number]) {
    this.start = new Position(lines[0], lines[1]);
    this.end = new Position(lines[2], lines[3]);
  }
}

class RelativePattern {
  readonly baseUri: URI;
  constructor(
    base: URI | { uri: URI },
    readonly pattern: string,
  ) {
    this.baseUri = 'uri' in base ? base.uri : base;
  }
}

export class CancellationTokenSource {
  private readonly emitter = new EventEmitter();
  readonly token = { isCancellationRequested: false, onCancellationRequested: this.emitter.event };
  cancel(): void {
    this.token.isCancellationRequested = true;
    this.emitter.fire();
  }
  dispose(): void {}
}

class CodeActionKind {
  static readonly Empty = new CodeActionKind('');
  static readonly QuickFix = new CodeActionKind('quickfix');
  static readonly Refactor = new CodeActionKind('refactor');
  static readonly RefactorExtract = new CodeActionKind('refactor.extract');
  static readonly RefactorInline = new CodeActionKind('refactor.inline');
  static readonly RefactorRewrite = new CodeActionKind('refactor.rewrite');
  static readonly Source = new CodeActionKind('source');
  static readonly SourceOrganizeImports = new CodeActionKind('source.organizeImports');
  static readonly SourceFixAll = new CodeActionKind('source.fixAll');
  constructor(readonly value: string) {}
  append(part: string): CodeActionKind {
    return new CodeActionKind(this.value === '' ? part : `${this.value}.${part}`);
  }
}

/** A class that the client only extends, or creates and hands to VS Code. */
function placeholder(): unknown {
  return class {
    readonly args: unknown[];
    constructor(...args: unknown[]) {
      this.args = args;
    }
  };
}

/** The names of all classes and enums: the client copies the ones it finds when it is loaded. */
const names = [
  ...readFileSync(path.join(root, 'node_modules/@types/vscode/index.d.ts'), 'utf8').matchAll(
    /export (?:class|enum) (\w+)/g,
  ),
].map(([, name]) => name);

export const types: Record<string, unknown> = {
  ...Object.fromEntries(names.map((name) => [name, placeholder()])),
  Uri: URI,
  Disposable,
  EventEmitter,
  Position,
  Range,
  RelativePattern,
  CancellationTokenSource,
  CodeActionKind,
  CancellationError: class extends Error {},
  LogLevel: { Off: 0, Trace: 1, Debug: 2, Info: 3, Warning: 4, Error: 5 },
  DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
};

/** An object that makes the properties which it lacks. */
export function lenient(known: Record<string, unknown>, make: (name: string) => unknown): Record<string, unknown> {
  return new Proxy(known, {
    get(target, name) {
      if (typeof name === 'symbol' || name in target) {
        return Reflect.get(target, name) as unknown;
      }
      return (target[name] = make(name));
    },
  });
}

export interface Filter {
  scheme?: string;
  language?: string;
  pattern?: { baseUri: URI | string | { uri: URI } };
}

/** Tells whether a file has the scheme, the language and the directory of one of the filters. */
export function matches(filters: Filter[], document: { uri: URI; languageId: string }): boolean {
  return filters.some(
    ({ scheme, language, pattern }) =>
      (scheme === undefined || scheme === document.uri.scheme) &&
      (language === undefined || language === document.languageId) &&
      (pattern === undefined || document.uri.fsPath.startsWith(`${directoryOf(pattern.baseUri)}/`)),
  );
}

function directoryOf(base: URI | string | { uri: URI }): string {
  if (typeof base === 'string') {
    return URI.parse(base).fsPath;
  }
  return ('uri' in base ? base.uri : base).fsPath;
}
