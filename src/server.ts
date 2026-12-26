import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import {
  CloseAction,
  ErrorAction,
  type ErrorHandler,
  LanguageClient,
  type LanguageClientOptions,
  MessageType,
  ShowMessageNotification,
  State,
} from 'vscode-languageclient/node';
import { closeAfterExit, findBinary, Unusable } from './binary';
import { moduleAbove } from './module';

/** How long a server may take to end by itself. */
const patience = 5000;

/**
 * How long it may take when the window closes: VS Code ends the extension host 5
 * seconds after it has called deactivate, and a server that is left then stays.
 */
const closingPatience = 3000;

/** The processes of all clients that run, also of folders that were removed. */
const running = new Set<ChildProcess>();

/** Kills the servers that do not end in the time that a closing window has. */
export async function endBeforeClosing(): Promise<void> {
  await Promise.all([...running].map((child) => exited(child, closingPatience)));
}

/** The golyze lsp of a workspace folder. */
export class FolderServer {
  private client?: Client;
  // The last start or stop. Each waits for the one before, so that two servers
  // never run at once.
  private last = Promise.resolve();
  private starting = new AbortController();
  private readonly toldModules = new Set<string>();

  constructor(
    readonly folder: vscode.WorkspaceFolder,
    private readonly log: vscode.LogOutputChannel,
    /** Tells whether the Go files in a directory belong to this folder. */
    private readonly owns: (dir: string) => boolean,
  ) {}

  /**
   * Starts the server, after the one that runs has ended. Returns why there is no
   * golyze to run, if so, and does not wait until the server is ready.
   */
  restart(): Promise<string | undefined> {
    const { signal } = this.supersede();
    return new Promise((resolve) => {
      void this.enqueue(async () => {
        const binary = signal.aborted ? undefined : await this.find(signal, resolve);
        resolve(undefined);
        if (binary !== undefined) {
          await this.start(binary, signal);
        }
      }).then(() => resolve(undefined));
    });
  }

  /** Waits for the starts and stops so far. */
  settled(): Promise<void> {
    return this.last;
  }

  /** Tells whether the server has files of another folder, or lacks some of its own. */
  isOutdated(): boolean {
    return this.client?.isOutdated() ?? false;
  }

  stop(): Promise<void> {
    this.supersede();
    return this.enqueue(async () => {});
  }

  /** Ends the start that runs, if one does: it can wait for a binary that hangs. */
  private supersede(): AbortController {
    this.starting.abort();
    this.starting = new AbortController();
    return this.starting;
  }

  private enqueue(then: () => Promise<void>): Promise<void> {
    this.last = this.last
      .then(async () => {
        await this.client?.end();
        this.client = undefined;
        await then();
      })
      .catch((error: unknown) => this.log.error(error as Error));
    return this.last;
  }

  private async find(signal: AbortSignal, unusable: (reason: string) => void): Promise<string | undefined> {
    const cwd = this.folder.uri.fsPath;
    // A shared workspace file can name a repository that is not cloned. Node.js
    // then reports the missing working directory as a missing golyze.
    if (await isMissing(cwd)) {
      this.log.info(`No server in ${cwd}: there is no such directory.`);
      return undefined;
    }
    try {
      return await findBinary(this.folder, signal);
    } catch (error) {
      if (signal.aborted) {
        return undefined;
      }
      if (!(error instanceof Unusable)) {
        throw error;
      }
      this.log.error(`No server in ${this.folder.uri.fsPath}: ${error.message}`);
      unusable(error.message);
      return undefined;
    }
  }

  private async start(binary: string, signal: AbortSignal): Promise<void> {
    const client = new Client(binary, this.folder, this.log, this.owns, (document) => this.opened(document));
    this.client = client;
    signal.addEventListener('abort', () => void client.end());
    if (!signal.aborted) {
      await client.begin();
    }
  }

  private opened(document: vscode.TextDocument): void {
    const root = moduleAbove(this.folder.uri.fsPath, document.uri.fsPath);
    if (root !== undefined && !this.toldModules.has(root)) {
      this.toldModules.add(root);
      void this.tellModule(root);
    }
  }

  private async tellModule(root: string): Promise<void> {
    const message = `golyze needs the root of the module, ${root}, and does not check the files that belong to it in ${this.folder.uri.fsPath}.`;
    this.log.warn(message);
    const open = 'Open Module Root';
    if ((await vscode.window.showWarningMessage(message, open)) === open) {
      await vscode.commands.executeCommand('vscode.openFolder', this.folder.uri.with({ path: root }));
    }
  }
}

/** A client that knows the processes it has started, and ends them. */
class Client extends LanguageClient {
  private ended?: Promise<void>;
  private started = false;
  private readonly processes = new Set<ChildProcess>();
  private readonly crashes: ErrorHandler;
  /** The open files that the server has. */
  private readonly given = new Set<string>();
  /** The directories of all files that it was ever given. */
  private readonly dirs = new Set<string>();

  constructor(
    private readonly binary: string,
    private readonly folder: vscode.WorkspaceFolder,
    private readonly log: vscode.LogOutputChannel,
    private readonly owns: (dir: string) => boolean,
    opened: (document: vscode.TextDocument) => void,
  ) {
    const options: LanguageClientOptions = {
      // A pattern relative to the folder needs no escaping of its path.
      documentSelector: [
        { scheme: 'file', language: 'go', pattern: { baseUri: folder.uri.toString(), pattern: '**' } },
      ],
      workspaceFolder: folder,
      initializationOptions: { trusted: [folder.uri.fsPath] },
      outputChannel: log,
      errorHandler: {
        error: async (error, message, count) => {
          const result = await this.crashes.error(error, message, count);
          if (this.state !== State.Starting || result.action !== ErrorAction.Shutdown) {
            return result;
          }
          // stop() fails while the client starts, which would leave start() pending.
          // The end of the output makes it fail. After a restart of the client
          // nothing else ends the process.
          this.processes.forEach((child) => {
            child.stdout?.destroy();
            child.kill();
          });
          return { action: ErrorAction.Continue, handled: true };
        },
        closed: () =>
          this.started && !this.ended ? this.crashes.closed() : { action: CloseAction.DoNotRestart, handled: true },
      },
      // begin() tells why there is no server.
      initializationFailedHandler: () => false,
      middleware: {
        // The files of a nested folder match the documentSelector too.
        didOpen: async (document, next) => {
          const dir = path.dirname(document.uri.fsPath);
          if (this.owns(dir)) {
            this.given.add(document.uri.toString());
            this.dirs.add(dir);
            await next(document);
            opened(document);
          }
        },
        didChange: async (event, next) => {
          if (this.has(event.document)) {
            await next(event);
          }
        },
        didSave: async (document, next) => {
          if (this.has(document)) {
            await next(document);
          }
        },
        didClose: async (document, next) => {
          if (this.given.delete(document.uri.toString())) {
            await next(document);
          }
        },
        provideCodeActions: (document, range, context, token, next) =>
          this.has(document) ? next(document, range, context, token) : undefined,
        // Another server can show the same findings before this one has ended.
        handleDiagnostics: (uri, diagnostics, next) => {
          if (!this.ended) {
            next(uri, diagnostics);
          }
        },
      },
    };
    super('golyze', 'golyze', () => this.spawn(), options);
    this.crashes = this.createDefaultErrorHandler();
    this.onNotification(ShowMessageNotification.type, ({ type, message }) => this.show(type, message));
  }

  async begin(): Promise<void> {
    try {
      await this.start();
      this.started = true;
      this.log.info(`${this.binary} is golyze ${this.initializeResult?.serverInfo?.version ?? 'of unknown version'}`);
    } catch {
      if (!this.ended) {
        void this.tellNotStarted();
        // The process can live on, when it refused to initialize.
        void this.end();
      }
    }
  }

  private async tellNotStarted(): Promise<void> {
    const show = 'Show Log';
    if ((await vscode.window.showErrorMessage(`${this.binary} lsp did not start.`, show)) === show) {
      this.log.show();
    }
  }

  /** Tells whether the server has files that belong to another folder, or lacks some of its own. */
  isOutdated(): boolean {
    const lacks = (document: vscode.TextDocument) =>
      document.uri.scheme === 'file' &&
      document.languageId === 'go' &&
      !this.has(document) &&
      this.owns(path.dirname(document.uri.fsPath));
    return (
      [...this.dirs].some((dir) => !this.owns(dir)) || (this.started && vscode.workspace.textDocuments.some(lacks))
    );
  }

  private has(document: vscode.TextDocument): boolean {
    return this.given.has(document.uri.toString());
  }

  /** Ends the server and removes its findings, and returns when none of its processes is left. */
  end(): Promise<void> {
    this.ended ??= (async () => {
      if (this.isRunning()) {
        this.diagnostics?.clear();
        await this.stop().catch((error: unknown) => this.log.warn(`golyze did not shut down: ${String(error)}`));
      } else {
        this.processes.forEach((child) => child.kill());
      }
      await Promise.all([...this.processes].map((child) => exited(child, patience)));
    })();
    return this.ended;
  }

  // begin() tells about a failed start without the stack that the client shows,
  // and what fails because the server was asked to end is no news to the user.
  override error(message: string, data?: unknown, showNotification?: boolean | 'force'): void {
    super.error(message, data, this.started && !this.ended ? showNotification : false);
  }

  private async spawn(): Promise<ChildProcess> {
    if (this.ended) {
      throw new Error('the server was stopped');
    }
    const cwd = this.folder.uri.fsPath;
    this.log.info(`Starting ${this.binary} lsp in ${cwd}`);
    const child = spawn(this.binary, ['lsp'], { cwd });
    this.processes.add(child);
    running.add(child);
    closeAfterExit(child);
    child.on('error', (error) => this.log.error(error));
    child.on('exit', (code, signal) => {
      this.processes.delete(child);
      running.delete(child);
      this.log.info(`${this.binary} lsp ended with ${signal ?? `exit code ${code}`}`);
    });
    try {
      await once(child, 'spawn');
    } catch (error) {
      this.processes.delete(child);
      running.delete(child);
      throw error;
    }
    return child;
  }

  private show(type: MessageType, message: string): void {
    // How to trust a directory in a client's settings, which this one does
    // itself. FolderServer tells about a module that lies above the folder.
    if (message.includes('initializationOptions')) {
      this.log.info(message);
      return;
    }
    switch (type) {
      case MessageType.Error:
        void vscode.window.showErrorMessage(message);
        break;
      case MessageType.Warning:
        void vscode.window.showWarningMessage(message);
        break;
      default:
        void vscode.window.showInformationMessage(message);
    }
  }
}

/** Tells whether there is no directory. One that cannot be looked at counts as there. */
async function isMissing(dir: string): Promise<boolean> {
  try {
    return !(await stat(dir)).isDirectory();
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === 'ENOENT' || code === 'ENOTDIR';
  }
}

/** Waits until a process has ended, and kills one that does not. */
async function exited(child: ChildProcess, after: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exit = once(child, 'exit');
  const late = new AbortController();
  void sleep(after, undefined, { signal: late.signal }).then(
    () => child.kill('SIGKILL'),
    () => {},
  );
  await exit;
  late.abort();
}
