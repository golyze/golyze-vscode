import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import {
  CloseAction,
  type ErrorHandler,
  LanguageClient,
  type LanguageClientOptions,
  MessageType,
  ShowMessageNotification,
} from 'vscode-languageclient/node';
import { findBinary, Unusable } from './binary';
import { moduleAbove } from './module';

const installation = 'https://github.com/golyze/golyze#installation';

/** How long a server may take to end by itself. */
const patience = 5000;

/** The golyze lsp of a workspace folder. */
export class FolderServer {
  private client?: Client;
  // The last start or stop. Each waits for the one before, so that two servers
  // never run at once.
  private last = Promise.resolve();
  private starting = new AbortController();
  private readonly toldModules = new Set<string>();

  constructor(
    private readonly folder: vscode.WorkspaceFolder,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  /** Starts the server, after the one that runs has ended. */
  restart(): Promise<void> {
    const { signal } = this.supersede();
    return this.enqueue(async () => {
      if (!signal.aborted) {
        await this.start(signal);
      }
    });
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

  private async start(signal: AbortSignal): Promise<void> {
    let binary: string;
    try {
      binary = await findBinary(this.folder, signal);
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      if (!(error instanceof Unusable)) {
        throw error;
      }
      this.log.error(error.message);
      void this.tellUnusable(error.message);
      return;
    }
    const client = new Client(binary, this.folder, this.log, (document) => this.opened(document));
    this.client = client;
    signal.addEventListener('abort', () => void client.end());
    if (!signal.aborted) {
      await client.begin();
    }
  }

  private async tellUnusable(message: string): Promise<void> {
    const show = 'Show Installation';
    if ((await vscode.window.showErrorMessage(message, show)) === show) {
      await vscode.env.openExternal(vscode.Uri.parse(installation));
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

  constructor(
    private readonly binary: string,
    private readonly folder: vscode.WorkspaceFolder,
    private readonly log: vscode.LogOutputChannel,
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
        error: (error, message, count) => this.crashes.error(error, message, count),
        closed: () =>
          this.started && !this.ended
            ? this.crashes.closed()
            : { action: CloseAction.DoNotRestart, handled: true },
      },
      // begin() tells why there is no server.
      initializationFailedHandler: () => false,
      middleware: {
        didOpen: async (document, next) => {
          await next(document);
          opened(document);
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

  /** Ends the server, and returns when none of its processes is left. */
  end(): Promise<void> {
    this.ended ??= (async () => {
      if (this.isRunning()) {
        await this.stop().catch((error: unknown) => this.log.warn(`golyze did not shut down: ${String(error)}`));
      } else {
        this.processes.forEach((child) => child.kill());
      }
      await Promise.all([...this.processes].map(exited));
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
    child.on('error', (error) => this.log.error(error));
    child.on('exit', (code, signal) => {
      this.processes.delete(child);
      this.log.info(`${this.binary} lsp ended with ${signal ?? `exit code ${code}`}`);
    });
    try {
      await once(child, 'spawn');
    } catch (error) {
      this.processes.delete(child);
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

/** Waits until a process has ended, and kills one that does not. */
async function exited(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exit = once(child, 'exit');
  const late = new AbortController();
  void sleep(patience, undefined, { signal: late.signal }).then(
    () => child.kill('SIGKILL'),
    () => {},
  );
  await exit;
  late.abort();
}
