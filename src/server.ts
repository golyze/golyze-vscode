import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import {
  CloseAction,
  ConnectionError,
  ErrorAction,
  ErrorCodes,
  type ErrorHandler,
  LanguageClient,
  type LanguageClientOptions,
  MessageType,
  ResponseError,
  ShowMessageNotification,
  State,
} from 'vscode-languageclient/node';
import { closeAfterExit, findBinary, Unusable } from './binary';
import { labelOf } from './label';
import { showError, showInformation, showWarning, Text, text } from './message';
import { type OutsideModule, outsideModule, placeOf, targetOf, writtenTarget } from './module';

/** How long a server may take to end by itself. */
const patience = 5000;

/**
 * How long it may take when the window closes: VS Code ends the extension host 5
 * seconds after it has called deactivate, and a server that is left then stays.
 */
const closingPatience = 3000;

/** How long a restarted server that failed to start may take to end. */
const grace = 1000;

/** What the client says of a restart that fails, which names no folder and no remedy. */
const restartFailures = ["golyze client: couldn't create connection to server.", 'Restarting server failed'];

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
  /** Where the folder led when golyze was allowed to start in it. */
  private readonly target: string;

  constructor(
    readonly folder: vscode.WorkspaceFolder,
    private readonly log: vscode.LogOutputChannel,
    /** Tells whether the Go files in a directory belong to this folder. */
    private readonly owns: (dir: string) => boolean,
    /** Returns the open folder whose server checks a module, if one does. */
    private readonly checkedFrom: (root: string) => string | undefined,
    /** Called instead of a start when the folder leads to another directory than before. */
    private readonly moved: (server: FolderServer) => void,
  ) {
    this.target = placeOf(folder.uri.fsPath);
  }

  /**
   * Starts the server, after the one that runs has ended. Returns why there is no
   * golyze to run, if so, and does not wait until the server is ready.
   */
  restart(): Promise<Text | undefined> {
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

  /**
   * Tells whether the folder is known to lead to the directory in which the user has
   * allowed golyze. Whoever can write to a repository can change where a link leads.
   */
  isInPlace(): boolean {
    return targetOf(this.folder.uri.fsPath) === this.target;
  }

  /**
   * Has to be asked before a server that runs gets something, since it can run code then.
   * A target that cannot be found out is another one here: a link can be written so that
   * only this lookup fails, and golyze still follows it.
   */
  hasStayed(): boolean {
    const target = targetOf(this.folder.uri.fsPath);
    if (target === undefined || target === this.target) {
      return true;
    }
    this.log.warn(`No server in ${this.folder.uri.fsPath}: it is not known to lead to ${this.target} any more.`);
    this.moved(this);
    return false;
  }

  /**
   * Has to be asked right before each start of a program in the folder. The caller tells
   * when the target cannot be found out: another question would only lead back here.
   */
  mayStart(): boolean {
    return targetOf(this.folder.uri.fsPath) !== null && this.hasStayed();
  }

  /** The directory that golyze may trust. */
  trusted(): string[] {
    return this.hasStayed() ? [writtenTarget(this.folder.uri.fsPath, this.target)] : [];
  }

  private async find(signal: AbortSignal, unusable: (reason: Text) => void): Promise<string | undefined> {
    const cwd = this.folder.uri.fsPath;
    // A shared workspace file can name a repository that is not cloned. Node.js
    // then reports the missing working directory as a missing golyze.
    if (await isMissing(cwd)) {
      this.log.info(`No server in ${cwd}: there is no such directory.`);
      return undefined;
    }
    try {
      return await findBinary(this.folder, { signal, mayStart: () => this.mayStart() });
    } catch (error) {
      if (signal.aborted) {
        return undefined;
      }
      if (!(error instanceof Unusable)) {
        throw error;
      }
      this.log.error(`No server in ${this.folder.uri.fsPath}: ${error.text.logged}`);
      unusable(error.text);
      return undefined;
    }
  }

  private async start(binary: string, signal: AbortSignal): Promise<void> {
    const client = new Client(binary, this.folder, this.log, this.owns, this, (documents) =>
      this.tellUnchecked(documents),
    );
    this.client = client;
    signal.addEventListener('abort', () => void client.end());
    if (!signal.aborted) {
      await client.begin();
    }
  }

  /** Tells once about each module of the documents that golyze does not check from this folder. */
  private tellUnchecked(documents: readonly vscode.TextDocument[]): void {
    for (const document of documents) {
      const module = outsideModule(this.folder.uri.fsPath, path.dirname(document.uri.fsPath));
      if (module !== undefined && !this.toldModules.has(module.root)) {
        this.toldModules.add(module.root);
        void (module.link === undefined ? this.tellAbove(module) : this.tellLinked(module.root, module.link));
      }
    }
  }

  private async tellAbove({ root }: OutsideModule): Promise<void> {
    const message = text`golyze needs the root of the module, ${Text.name(root)}, and does not check the files that belong to it in ${Text.name(this.folder.uri.fsPath)}.`;
    await this.tellOutside({ root, message });
  }

  private async tellLinked(root: string, link: string): Promise<void> {
    const message = text`golyze does not check the module ${Text.name(root)} through the link ${Text.name(link)}, which leads out of the folder.`;
    // The folder of this window is checked, and stays open.
    await this.tellOutside({
      root,
      message,
      offer: text` Open the root of the module to check it.`,
      forceNewWindow: true,
    });
  }

  /** Offers to open the root of a module, unless an open folder has it checked already. */
  private async tellOutside(module: {
    root: string;
    message: Text;
    /** What to add to the message when the button is there. */
    offer?: Text;
    forceNewWindow?: boolean;
  }): Promise<void> {
    const { root, message, offer = text``, forceNewWindow = false } = module;
    const from = this.checkedFrom(root);
    if (from !== undefined) {
      await this.warn(text`Open its files from the folder ${Text.name(from)}, which is open too. ${message}`);
    } else if (await this.offerRoot(text`${message}${offer}`)) {
      await vscode.commands.executeCommand('vscode.openFolder', this.folder.uri.with({ path: root }), {
        forceNewWindow,
      });
    }
  }

  /** Shows a message, and returns whether the user wants to open the root of the module. */
  private async offerRoot(message: Text): Promise<boolean> {
    const open = 'Open Module Root';
    return (await this.warn(message, open)) === open;
  }

  /** Logs a text with the paths as they are, and shows it. */
  private warn(message: Text, ...buttons: string[]): Thenable<string | undefined> {
    this.log.warn(message.logged);
    return showWarning(message, ...buttons);
  }
}

/** A client that knows the processes it has started, and ends them. */
class Client extends LanguageClient {
  private ended?: Promise<void>;
  private started = false;
  /** How often the connection to a server has closed by itself. */
  private closes = 0;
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
    /** Tells what golyze may do in the folder, whose links can lead elsewhere by now. */
    private readonly permit: Pick<FolderServer, 'hasStayed' | 'mayStart' | 'trusted'>,
    /** Looks for modules that golyze does not check among files that the server has. */
    private readonly tellUnchecked: (documents: readonly vscode.TextDocument[]) => void,
  ) {
    const options: LanguageClientOptions = {
      // A pattern relative to the folder needs no escaping of its path.
      documentSelector: [
        { scheme: 'file', language: 'go', pattern: { baseUri: folder.uri.toString(), pattern: '**' } },
      ],
      workspaceFolder: folder,
      // Not the folder: golyze looks up where links lead at each check, and would
      // trust another directory once they have changed.
      initializationOptions: () => ({ trusted: permit.trusted() }),
      outputChannel: log,
      errorHandler: {
        error: async (error, message, count) => {
          // It can change while the default handler is asked.
          const { state } = this;
          if (state === State.Running) {
            if (isBrokenPipe(error)) {
              // The default handler would give golyze up. The end of the process
              // leads to closed(), which restarts it.
              this.processes.forEach((child) => child.kill('SIGKILL'));
            } else if (!this.ended) {
              void this.tellWithLog(
                text`${Text.name(this.binary)} lsp was stopped${inFolder(folder)}, because it wrote invalid output.`,
              );
              void this.end();
            }
            return { action: ErrorAction.Continue, handled: true };
          }
          const result = await this.crashes.error(error, message, count);
          // closed() or tellIfGivenUp() tells about a restart that fails.
          if (state !== State.Starting || result.action !== ErrorAction.Shutdown) {
            return { ...result, handled: true };
          }
          // start() stays pending until the end of the output makes it fail. After
          // a restart of the client nothing else ends the process.
          this.processes.forEach((child) => {
            child.stdout?.destroy();
            child.kill();
          });
          return { action: ErrorAction.Continue, handled: true };
        },
        closed: async () => {
          this.closes++;
          if (!this.started || this.ended) {
            return { action: CloseAction.DoNotRestart, handled: true };
          }
          const result = await this.crashes.closed();
          if (result.message === undefined) {
            return result;
          }
          // The default message has the name of the client, which all folders share.
          const [server, crashes = text``] = result.message
            .split(' crashed ', 2)
            .map((part) => Text.from(part, folder.uri.fsPath));
          const message = text`${server}${inFolder(folder)} crashed ${crashes}`;
          void this.tellFailure(message);
          return { ...result, message: message.logged, handled: true };
        },
      },
      // begin() or tellIfGivenUp() tells why there is no server.
      initializationFailedHandler: () => false,
      middleware: {
        // golyze runs code only after one of these. It would also trust what has taken
        // the place of the directory by now.
        sendNotification: async (type, next, params) => {
          if (permit.hasStayed()) {
            await next(type, params);
          }
        },
        sendRequest: async (type, params, token, next) => {
          if (!permit.hasStayed()) {
            // The client answers this one with nothing, and shows no error.
            throw new ResponseError(ErrorCodes.PendingResponseRejected, 'the server was stopped');
          }
          return await next(type, params, token);
        },
        // The files of a nested folder match the documentSelector too.
        didOpen: async (document, next) => {
          const dir = path.dirname(document.uri.fsPath);
          if (this.owns(dir)) {
            this.given.add(document.uri.toString());
            this.dirs.add(dir);
            await next(document);
            this.tellUnchecked([document]);
          }
        },
        didChange: async (event, next) => {
          // The client sends changes later, past sendNotification.
          if (this.has(event.document) && permit.hasStayed()) {
            await next(event);
          }
        },
        didSave: async (document, next) => {
          if (this.has(document)) {
            await next(document);
            // A .golyze.yaml can apply by now. golyze says nothing about a link
            // that it takes for a directory of the module which has it.
            this.tellUnchecked([document]);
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

  private tellNotStarted(): Promise<void> {
    return this.tellWithLog(text`${Text.name(this.binary)} lsp did not start${inFolder(this.folder)}.`);
  }

  private async tellWithLog(message: Text): Promise<void> {
    const show = 'Show Log';
    if ((await showError(message, show)) === show) {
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
        await super.stop().catch((error: unknown) => this.log.warn(`golyze did not shut down: ${String(error)}`));
      } else {
        this.processes.forEach((child) => child.kill());
      }
      await Promise.all([...this.processes].map((child) => exited(child, patience)));
    })();
    return this.ended;
  }

  // The client calls this when its start fails, although closed() can have it start
  // again by then, and the stop would end up as the state of that start. begin()
  // and tellIfGivenUp() call end() if nothing else follows.
  override async stop(): Promise<void> {}

  // After a crash the client calls this again, and only logs what comes of it.
  override async start(): Promise<void> {
    const restart = this.started;
    const closes = this.closes;
    try {
      await super.start();
    } catch (error) {
      if (restart) {
        void this.tellIfGivenUp(closes);
      }
      throw error;
    }
  }

  // A server that ends is restarted, or the crashes are told. Nothing follows one
  // that could not be spawned, or that refused to initialize and lives on.
  private async tellIfGivenUp(closes: number): Promise<void> {
    await sleep(grace);
    if (!this.ended && this.closes === closes) {
      void this.tellNotStarted();
      void this.end();
    }
  }

  // begin() and tellIfGivenUp() tell about a failed start without what the client
  // shows, and what fails because the server was asked to end is no news. closed()
  // tells about one that ended by itself, if it is not restarted.
  override error(message: string, data?: unknown, showNotification: boolean | 'force' = true): void {
    // The client would show what it logs, with the links that VS Code makes of paths.
    super.error(message, data, false);
    const told = restartFailures.includes(message) || isBrokenPipe(data);
    if (this.started && !this.ended && showNotification && !told) {
      void this.tellFailure(
        Text.from(data instanceof Error ? `${message}\n${data.message}` : message, this.folder.uri.fsPath),
      );
    }
  }

  private async tellFailure(message: Text): Promise<void> {
    const show = 'Go to output';
    if ((await showError(message, show)) === show) {
      this.log.show(true);
    }
  }

  private async spawn(): Promise<ChildProcess> {
    if (this.ended || !this.permit.mayStart()) {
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
      this.log.info(`${this.binary} lsp ended with ${signal ?? `exit code ${code}`} in ${cwd}`);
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
    // It says how to trust a module in a client's settings, which this one does
    // itself. golyze sends it once a .golyze.yaml applies to a file of the module,
    // which can be long after the file was opened.
    if (message.includes('initializationOptions')) {
      this.log.info(message);
      this.tellUnchecked(vscode.workspace.textDocuments.filter((document) => this.has(document)));
      return;
    }
    const line = Text.from(message, this.folder.uri.fsPath);
    switch (type) {
      case MessageType.Error:
        void showError(line);
        break;
      case MessageType.Warning:
        void showWarning(line);
        break;
      default:
        void showInformation(line);
    }
  }
}

/** " in <folder>" for a message, which needs it only when several folders are open. */
function inFolder(folder: vscode.WorkspaceFolder): Text {
  return (vscode.workspace.workspaceFolders?.length ?? 0) > 1 ? text` in ${labelOf(folder)}` : text``;
}

/**
 * Tells whether an error means that nothing can be written to a server, or read
 * from it, any more. One about what the server wrote has no code.
 */
function isBrokenPipe(error: unknown): boolean {
  return (
    error instanceof ConnectionError ||
    (error instanceof ResponseError && error.code === ErrorCodes.MessageWriteError) ||
    typeof (error as NodeJS.ErrnoException | undefined)?.code === 'string'
  );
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
