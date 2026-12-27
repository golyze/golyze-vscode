import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';
import { labelOf, shortPathOf } from './label';
import { showError, showInformation, Text, text } from './message';
import { liesIn, ownerOf, realOwnerOf, targetOf } from './module';
import { FolderServer } from './server';

const installation = 'https://github.com/golyze/golyze#installation';

/** How long the message about one folder waits for the golyze of another. */
const patience = 10_000;

/** VS Code shows this many characters of a message, and cuts off the rest. */
const longestMessage = 1_000;

/** VS Code drops a toast that comes sooner than this after a few others, and leaves it only in the notification center. */
const toastInterval = 800;

function foldersOnDisk(): vscode.WorkspaceFolder[] {
  return (vscode.workspace.workspaceFolders ?? []).filter(({ uri }) => uri.scheme === 'file');
}

function keyOf(folder: vscode.WorkspaceFolder): string {
  return folder.uri.toString();
}

function isGo(document: vscode.TextDocument): boolean {
  return document.languageId === 'go';
}

/** The question whether golyze may start in folders. */
function questionAbout(folders: vscode.WorkspaceFolder[]): Text {
  // Not the name alone: VS Code keeps one of two notifications with the same
  // text, and folders with the same name can be added one after the other.
  const paths = Text.join(
    folders.map((folder) => Text.quoted(shortPathOf(folder))),
    ', ',
  );
  return text`golyze can run code of ${paths}, such as ${folders.length > 1 ? text`their` : text`its`} Go rules. Start it there?`;
}

/**
 * The servers of all folders of the window. It has to exist from the start of the
 * window, to know which folders were added later, and does nothing else until a
 * Go file is open.
 */
export class FolderServers implements vscode.Disposable {
  /** By the URI of the folder. */
  private servers = new Map<string, FolderServer>();
  /** The added folders in which the user has not let golyze start. */
  private pending = new Map<string, vscode.WorkspaceFolder>();
  /** Those of the pending folders whose question has not been shown yet. */
  private unasked = new Set<vscode.WorkspaceFolder>();
  /** Whether questions are being shown, one after the other. */
  private asking = false;
  private readonly subscriptions: vscode.Disposable[];
  /** Whether a Go file was open. */
  private running = false;

  constructor(private readonly log: vscode.LogOutputChannel) {
    // Which folder a module belongs to depends on where the go.mod files are.
    const modules = vscode.workspace.createFileSystemWatcher('**/go.mod', false, true, false);
    this.subscriptions = [
      modules,
      modules.onDidCreate(() => this.serve([])),
      modules.onDidDelete(() => this.serve([])),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.update()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        const changed = [...this.servers.values()].filter(({ folder }) =>
          event.affectsConfiguration('golyze.path', folder),
        );
        void this.start(changed);
      }),
      vscode.workspace.onDidOpenTextDocument((document) => {
        if (!this.running && isGo(document)) {
          void this.restart();
        }
      }),
    ];
    this.serve(foldersOnDisk());
    if (vscode.workspace.textDocuments.some(isGo)) {
      void this.restart();
    }
  }

  dispose(): void {
    vscode.Disposable.from(...this.subscriptions).dispose();
  }

  get size(): number {
    return this.servers.size + this.pending.size;
  }

  /** Restarts all servers, and asks again about the folders that have none. */
  restart(): Promise<void> {
    this.running = true;
    void this.ask([...this.pending.values()]);
    return this.start([...this.servers.values()]);
  }

  async stop(): Promise<void> {
    // A server that finds its folder moved would have it added again.
    this.running = false;
    await Promise.all([...this.servers.values()].map((server) => server.stop()));
  }

  /** Follows a change of the folders that are open. */
  private update(): void {
    const folders = foldersOnDisk();
    const open = new Set(folders.map(keyOf));
    for (const [key, server] of this.servers) {
      if (!open.has(key)) {
        this.servers.delete(key);
        void server.stop();
      }
    }
    this.pending = new Map([...this.pending].filter(([key]) => open.has(key)));
    const added = folders.filter((folder) => !this.servers.has(keyOf(folder)) && !this.pending.has(keyOf(folder)));
    // VS Code trusts a folder with the one that it lies in. One that has moved is
    // not that one any more, and says so itself only when it starts again.
    const known = [...this.servers.values()]
      .filter((server) => server.isInPlace())
      .map((server) => server.folder.uri.fsPath);
    const nested = added.filter(({ uri }) => liesIn(uri.fsPath, known));
    const others = added.filter((folder) => !nested.includes(folder));
    others.forEach((folder) => this.pending.set(keyOf(folder), folder));
    this.serve(nested);
    void this.ask(others);
  }

  /** Treats a folder that leads to another directory by now as one that was just added. */
  private addAgain(server: FolderServer): void {
    const key = keyOf(server.folder);
    if (this.servers.get(key) === server) {
      this.servers.delete(key);
      void server.stop();
      this.update();
    }
  }

  /**
   * Asks whether golyze may start in added folders. When the user has told VS Code
   * that such a folder is not trusted, it is added all the same, and isTrusted
   * stays true until the extensions end, which a debug session can hold up.
   * Many folders get several questions, each about the folders that it shows.
   */
  private async ask(folders: vscode.WorkspaceFolder[]): Promise<void> {
    if (!this.running) {
      return;
    }
    folders.forEach((folder) => this.unasked.add(folder));
    if (this.asking) {
      return;
    }
    this.asking = true;
    for (let group = this.nextGroup(); group.length > 0; group = this.nextGroup()) {
      void this.askAbout(group);
      await sleep(toastInterval);
    }
    this.asking = false;
  }

  /** Takes as many of the unasked folders as a question shows in full, or one whose own question is too long. */
  private nextGroup(): vscode.WorkspaceFolder[] {
    const folders = this.stillPending([...this.pending.values()].filter((folder) => this.unasked.has(folder)));
    let count = 1;
    while (count < folders.length && questionAbout(folders.slice(0, count + 1)).shown.length <= longestMessage) {
      count++;
    }
    this.unasked = new Set(folders.slice(count));
    return folders.slice(0, count);
  }

  /**
   * Leaves out folders that were removed or have a server. The event of a removal
   * comes later than the removal. A folder that was added again meanwhile is
   * another object, and has a question of its own.
   */
  private stillPending(folders: vscode.WorkspaceFolder[]): vscode.WorkspaceFolder[] {
    const open = foldersOnDisk().map(keyOf);
    return folders.filter((folder) => open.includes(keyOf(folder)) && this.pending.get(keyOf(folder)) === folder);
  }

  private async askAbout(folders: vscode.WorkspaceFolder[]): Promise<void> {
    const start = 'Start';
    const targets = new Map(folders.map((folder) => [folder, targetOf(folder.uri.fsPath)]));
    const answer = await showInformation(questionAbout(folders), start);
    if (answer === start) {
      // The question can have been there for hours, and a link leads elsewhere by now.
      const pending = this.stillPending(folders);
      const same = pending.filter((folder) => targetOf(folder.uri.fsPath) === targets.get(folder));
      this.serve(same);
      void this.ask(pending.filter((folder) => !same.includes(folder)));
    }
  }

  /**
   * Starts servers for folders. A server that was given files that belong to
   * another one now, or lacks some of its own, starts again, since golyze goes on
   * checking a module whose files were all closed.
   */
  private serve(folders: vscode.WorkspaceFolder[]): void {
    const added = folders.map(
      (folder) =>
        new FolderServer(
          folder,
          this.log,
          (dir) => this.owns(folder, dir),
          (root) => realOwnerOf(root, this.paths()),
          (server) => this.addAgain(server),
        ),
    );
    for (const server of added) {
      this.pending.delete(keyOf(server.folder));
      this.servers.set(keyOf(server.folder), server);
    }
    void this.start([...this.servers.values()].filter((server) => added.includes(server) || server.isOutdated()));
  }

  private owns(folder: vscode.WorkspaceFolder, dir: string): boolean {
    return ownerOf(dir, this.paths()) === folder.uri.fsPath;
  }

  /** The folders that have a server. */
  private paths(): string[] {
    return [...this.servers.values()].map((server) => server.folder.uri.fsPath);
  }

  /** Starts servers, and tells in one message which have no golyze to run. */
  private async start(servers: FolderServer[]): Promise<void> {
    if (!this.running) {
      return;
    }
    const problems = new Map<FolderServer, Text>();
    const tell = () => {
      const names = new Map<string, { problem: Text; names: Text[] }>();
      for (const server of servers) {
        const problem = problems.get(server);
        if (problem !== undefined) {
          names.set(problem.logged, {
            problem,
            names: [...(names.get(problem.logged)?.names ?? []), labelOf(server.folder)],
          });
        }
      }
      problems.clear();
      if (names.size > 0) {
        void this.tellUnusable([...names.values()]);
      }
    };
    const all = Promise.all(
      servers.map(async (server) => {
        const problem = await server.restart();
        if (problem !== undefined) {
          problems.set(server, problem);
        }
      }),
    );
    await Promise.race([all, sleep(patience)]);
    tell();
    await all;
    tell();
    await Promise.all(servers.map((server) => server.settled()));
  }

  private async tellUnusable(problems: { problem: Text; names: Text[] }[]): Promise<void> {
    const several = this.size > 1;
    const message = Text.join(
      problems.map(({ problem, names }) =>
        several ? text`golyze did not start in ${Text.join(names, ', ')}: ${problem}` : problem,
      ),
      ' ',
    );
    const show = 'Show Installation';
    if ((await showError(message, show)) === show) {
      await vscode.env.openExternal(vscode.Uri.parse(installation));
    }
  }
}
