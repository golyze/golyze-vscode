// Runs the bundled extension from activate() to deactivate() without VS Code: its
// API is made of plain objects, the language client, the processes and golyze are
// the real ones.
import childProcess, { type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import timers, { setTimeout as sleep } from 'node:timers/promises';
import { compileFunction } from 'node:vm';
import { URI } from 'vscode-uri';
import { root } from '../harness/vscode';
import {
  CancellationTokenSource,
  type Disposable,
  EventEmitter,
  type Filter,
  lenient,
  matches,
  Range,
  types,
} from './vscode';

/** How much shorter the waits of the extension and of the client are than in VS Code. */
export const speed = 10;

/** VS Code ends the extension host so long after it has called deactivate. */
const closingTime = 5000 / speed;

/** VS Code shows so many characters of a message. */
const shownLength = 1000;

const bundle = process.env.GOLYZE_BUNDLE ?? path.join(root, 'dist', 'extension.js');

interface Extension {
  activate(context: { subscriptions: { dispose(): unknown }[] }): void;
  deactivate(): Promise<void>;
}

export interface Message {
  severity: 'error' | 'warning' | 'information';
  /** What the extension has given to VS Code. */
  text: string;
  /** The part that VS Code shows. */
  shown: string;
  buttons: string[];
}

interface Folder {
  uri: URI;
  name: string;
  index: number;
}

interface Provider {
  provideCodeActions(...args: unknown[]): unknown;
}

/** A file that is open in an editor. */
export class Document {
  readonly languageId: string;
  readonly fileName: string;
  readonly isClosed = false;
  readonly isDirty = false;
  version = 1;
  private text: string;

  constructor(readonly uri: URI) {
    this.fileName = uri.fsPath;
    this.languageId = uri.fsPath.endsWith('.go') ? 'go' : 'plaintext';
    this.text = readFileSync(uri.fsPath, 'utf8');
  }

  getText(): string {
    return this.text;
  }

  /** Replaces the text, and returns the change as VS Code tells it. */
  replace(text: string): unknown {
    const lines = this.text.split('\n');
    const range = new Range(0, 0, lines.length - 1, lines[lines.length - 1].length);
    const change = { range, rangeOffset: 0, rangeLength: this.text.length, text };
    this.text = text;
    this.version++;
    return change;
  }
}

function toFolder(dir: string, index: number): Folder {
  return { uri: URI.file(dir), name: path.basename(dir), index };
}

function directoryOf(scope: unknown): string | undefined {
  const { uri = scope } = (scope ?? {}) as { uri?: unknown };
  return uri instanceof URI ? uri.fsPath : undefined;
}

export class Window {
  readonly messages: Message[] = [];
  /** The lines of the output channel. */
  readonly log: string[] = [];
  /** When each line of the log was written, in ms. */
  readonly logTimes: number[] = [];
  /** What the extension has thrown while the window closed. */
  readonly errors: unknown[] = [];
  /** The VS Code commands that were run, with their arguments. */
  readonly commands: string[] = [];
  /** Called right after the extension has started a program in a directory. */
  onStart: (dir: string) => void = () => {};
  /** Decides which button of a message is pressed. */
  answer: (message: Message) => string | undefined | Promise<string | undefined> = () => undefined;

  private folders: Folder[];
  private readonly documents: Document[] = [];
  private readonly settings = new Map<string, unknown>();
  private readonly events = new Map<string, EventEmitter>();
  private readonly registered = new Map<string, (...args: unknown[]) => unknown>();
  private readonly providers = new Set<{ kind: string; filters: Filter[]; provider: Provider }>();
  private readonly findings = new Set<Map<string, unknown[]>>();
  private readonly subscriptions: { dispose(): unknown }[] = [];
  private readonly extension: Extension;
  private closing?: Promise<void>;

  /** Opens folders. `home` is the home directory that the extension sees. */
  constructor(folders: string[], { home }: { home: string }) {
    this.folders = folders.map(toFolder);
    this.extension = this.load(home);
    this.extension.activate({ subscriptions: this.subscriptions });
  }

  /** The directories of the folders that are open. */
  get openFolders(): string[] {
    return this.folders.map(({ uri }) => uri.fsPath);
  }

  open(file: string): Document {
    const document = new Document(URI.file(file));
    this.documents.push(document);
    this.event('onDidOpenTextDocument').fire(document);
    return document;
  }

  edit(document: Document, text: string): void {
    this.event('onDidChangeTextDocument').fire({ document, contentChanges: [document.replace(text)] });
  }

  save(document: Document): void {
    writeFileSync(document.fileName, document.getText());
    this.event('onDidSaveTextDocument').fire(document);
  }

  /** Sets golyze.path for all folders, or for one. */
  setPath(value: string | undefined, folder = ''): void {
    this.settings.set(folder, value);
    this.event('onDidChangeConfiguration').fire({
      affectsConfiguration: (_section: string, scope: unknown) => folder === '' || directoryOf(scope) === folder,
    });
  }

  /** Changes which folders are open. Another first folder would restart the extensions in VS Code. */
  setFolders(dirs: string[]): void {
    const before = this.folders;
    this.folders = dirs.map((dir, i) => before.find(({ uri }) => uri.fsPath === dir) ?? toFolder(dir, i));
    this.event('onDidChangeWorkspaceFolders').fire({
      added: this.folders.filter((folder) => !before.includes(folder)),
      removed: before.filter((folder) => !this.folders.includes(folder)),
    });
  }

  async restart(): Promise<void> {
    await this.execute('golyze.restartServer');
  }

  /** Tells whether a client that runs serves a file: it registers its features then. */
  isServed(file: string): boolean {
    const document = { uri: URI.file(file), languageId: 'go' };
    return [...this.providers].some(({ filters }) => matches(filters, document));
  }

  /** How many findings the editor shows for a file. */
  findingsOf(document: Document): number {
    const key = document.uri.toString();
    return [...this.findings].reduce((sum, all) => sum + (all.get(key)?.length ?? 0), 0);
  }

  closeDocument(document: Document): void {
    this.documents.splice(this.documents.indexOf(document), 1);
    this.event('onDidCloseTextDocument').fire(document);
  }

  /** Asks for code actions, as VS Code does for the file in front, or for one kind, as it does before a save. */
  askForActions(document: Document, only?: string): void {
    for (const { kind, filters, provider } of this.providers) {
      if (kind === 'registerCodeActionsProvider' && matches(filters, document)) {
        const context = { diagnostics: [], triggerKind: 2, only: only && { value: only } };
        const { token } = new CancellationTokenSource();
        Promise.resolve(provider.provideCodeActions(document, new Range(0, 0, 1, 0), context, token)).catch(() => {});
      }
    }
  }

  /** Closes the window as VS Code does: it disposes the subscriptions while deactivate runs, and does not wait long. */
  close(): Promise<void> {
    this.closing ??= (async () => {
      const end = this.extension.deactivate().catch((error: unknown) => void this.errors.push(error));
      for (const subscription of this.subscriptions) {
        try {
          subscription.dispose();
        } catch (error) {
          this.errors.push(error);
        }
      }
      await Promise.race([end, sleep(closingTime)]);
    })();
    return this.closing;
  }

  /** What the client writes findings to. VS Code shows those of all clients. */
  private collection(): unknown {
    const all = new Map<string, unknown[]>();
    this.findings.add(all);
    return {
      set: (uri: URI, findings: unknown[]) => all.set(uri.toString(), findings),
      delete: (uri: URI) => all.delete(uri.toString()),
      clear: () => all.clear(),
      dispose: () => all.clear(),
    };
  }

  private event(name: string): EventEmitter {
    const event = this.events.get(name) ?? new EventEmitter();
    this.events.set(name, event);
    return event;
  }

  private async execute(name: string, ...args: unknown[]): Promise<unknown> {
    const command = this.registered.get(name);
    if (command === undefined) {
      this.commands.push([name, ...args.map(String)].join(' '));
    }
    return await command?.(...args);
  }

  /** Evaluates the bundle with the modules that it gets from this window. */
  private load(home: string): Extension {
    const watched =
      <Args extends [string, string[], { cwd: string }, ...unknown[]], Child extends { pid?: number }>(
        start: (...args: Args) => Child,
      ) =>
      (...args: Args): Child => {
        const child = start(...args);
        if (child.pid !== undefined) {
          this.onStart(args[2].cwd);
        }
        return child;
      };
    const modules: Record<string, unknown> = {
      vscode: this.api(),
      'node:child_process': {
        ...childProcess,
        spawn: watched(childProcess.spawn as (...args: [string, string[], { cwd: string }]) => ChildProcess),
        execFile: watched(childProcess.execFile as (...args: [string, string[], { cwd: string }]) => ChildProcess),
      },
      'node:os': { ...os, homedir: () => home },
      'node:timers/promises': {
        ...timers,
        setTimeout: (ms: number, ...rest: [unknown?, object?]) => sleep(ms / speed, ...rest),
      },
    };
    const real = createRequire(bundle);
    const module = { exports: {} };
    const run = compileFunction(
      readFileSync(bundle, 'utf8'),
      ['require', 'module', 'exports', 'setTimeout', '__filename', '__dirname'],
      { filename: bundle },
    ) as (...args: unknown[]) => void;
    run(
      (name: string) => modules[name] ?? (real(name) as unknown),
      module,
      module.exports,
      (callback: () => void, ms: number, ...rest: []) => setTimeout(callback, ms / speed, ...rest),
      bundle,
      path.dirname(bundle),
    );
    return module.exports as Extension;
  }

  private api(): unknown {
    const event = (name: string) => (/^on(Did|Will)/.test(name) ? this.event(name).event : undefined);
    const show =
      (severity: Message['severity']) =>
      async (text: string, ...items: unknown[]) => {
        const buttons = items.filter((item) => typeof item === 'string');
        const message = { severity, text, shown: text.slice(0, shownLength), buttons };
        this.messages.push(message);
        const answer = await this.answer(message);
        return answer !== undefined && buttons.includes(answer) ? answer : undefined;
      };
    const register = (kind: string) => (filters: Filter[], provider: Provider) => {
      const entry = { kind, filters, provider };
      this.providers.add(entry);
      return { dispose: () => this.providers.delete(entry) };
    };
    // The getters are read each time, so the objects are not spread into others.
    const workspace = {
      isTrusted: true,
      notebookDocuments: [],
      getConfiguration: (section: string, scope: unknown) => ({
        get: (key: string, fallback?: unknown) =>
          section === 'golyze' && key === 'path'
            ? (this.settings.get(directoryOf(scope) ?? '') ?? this.settings.get('') ?? fallback)
            : fallback,
      }),
      createFileSystemWatcher: () => ({
        onDidCreate: new EventEmitter().event,
        onDidChange: new EventEmitter().event,
        onDidDelete: new EventEmitter().event,
        dispose: () => {},
      }),
    };
    Object.defineProperty(workspace, 'workspaceFolders', { get: () => this.folders });
    Object.defineProperty(workspace, 'textDocuments', { get: () => this.documents });
    return {
      ...types,
      version: '1.151.1',
      env: { language: 'en', appName: 'Test', openExternal: () => Promise.resolve(true) },
      workspace: lenient(workspace, event),
      window: lenient(
        {
          visibleTextEditors: [],
          activeTextEditor: undefined,
          tabGroups: { all: [], onDidChangeTabs: event('onDidChangeTabs') },
          showErrorMessage: show('error'),
          showWarningMessage: show('warning'),
          showInformationMessage: show('information'),
          createOutputChannel: () => this.channel(),
        },
        event,
      ),
      languages: lenient(
        {
          match: (filters: Filter[], document: Document) => (matches(filters, document) ? 10 : 0),
          createDiagnosticCollection: () => this.collection(),
        },
        (name) => (name.startsWith('register') ? register(name) : event(name)),
      ),
      commands: {
        registerCommand: (name: string, command: (...args: unknown[]) => unknown): Pick<Disposable, 'dispose'> => {
          this.registered.set(name, command);
          return { dispose: () => this.registered.delete(name) };
        },
        executeCommand: (name: string, ...args: unknown[]) => this.execute(name, ...args),
      },
    };
  }

  private channel(): unknown {
    let disposed = false;
    const write = (text: unknown) => {
      if (disposed) {
        throw new Error('Channel has been closed');
      }
      this.log.push(text instanceof Error ? String(text.stack) : String(text));
      this.logTimes.push(Math.round(performance.now()));
    };
    const levels = ['trace', 'debug', 'info', 'warn', 'error', 'append', 'appendLine'];
    return {
      ...Object.fromEntries(levels.map((level) => [level, write])),
      name: 'golyze',
      logLevel: 3,
      onDidChangeLogLevel: new EventEmitter().event,
      show: () => {},
      dispose: () => {
        disposed = true;
      },
    };
  }
}
