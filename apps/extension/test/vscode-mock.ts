import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Minimal stand-in for the `vscode` module so the extension can be activated in
 * a plain Node test. Only the surface the extension actually uses exists here.
 */

export class Uri {
  private constructor(
    readonly fsPath: string,
    readonly scheme = "file",
  ) {}

  static file(path: string): Uri {
    return new Uri(path);
  }

  static joinPath(base: Uri, ...parts: string[]): Uri {
    return new Uri([base.fsPath, ...parts].join("/").replace(/\/+/g, "/"));
  }

  toString(): string {
    return `${this.scheme}://${this.fsPath}`;
  }
}

export const ViewColumn = { Beside: 2, Active: 1 } as const;
export const StatusBarAlignment = { Left: 1, Right: 2 } as const;

export class MockStatusBarItem {
  text = "";
  tooltip = "";
  command = "";
  shown = false;
  show() {
    this.shown = true;
  }
  hide() {
    this.shown = false;
  }
  dispose() {}
}

export class MockWebview {
  html = "";
  cspSource = "vscode-webview:";
  messages: unknown[] = [];
  private listeners: Array<(message: unknown) => void> = [];
  async postMessage(message: unknown): Promise<boolean> {
    this.messages.push(message);
    return true;
  }
  onDidReceiveMessage(listener: (message: unknown) => void) {
    this.listeners.push(listener);
    return { dispose: () => {} };
  }
  fire(message: unknown): void {
    for (const listener of this.listeners) listener(message);
  }
  get lastState(): unknown {
    const stateMessage = [...this.messages].reverse().find(
      (m) => (m as { type?: string }).type === "state",
    ) as { state?: unknown } | undefined;
    return stateMessage?.state;
  }
}

export class MockPanel {
  readonly webview = new MockWebview();
  revealed = 0;
  disposed = false;
  private disposeListeners: Array<() => void> = [];
  constructor(
    readonly viewType: string,
    readonly title: string,
  ) {}
  reveal(): this {
    this.revealed++;
    return this;
  }
  onDidDispose(listener: () => void) {
    this.disposeListeners.push(listener);
    return { dispose: () => {} };
  }
  dispose(): void {
    this.disposed = true;
    for (const listener of this.disposeListeners) listener();
  }
}

export const __mock: {
  panels: MockPanel[];
  statusBarItems: MockStatusBarItem[];
  commands: Map<string, (...args: unknown[]) => unknown>;
  activeTextEditor: unknown;
  workspaceFolders: Array<{ uri: Uri; name: string; index: number }> | undefined;
  inputBoxResult: string | undefined;
  settings: Record<string, unknown>;
  messages: string[];
  files: Uri[];
} = {
  panels: [],
  statusBarItems: [],
  commands: new Map(),
  activeTextEditor: undefined,
  workspaceFolders: undefined,
  inputBoxResult: undefined,
  settings: {},
  messages: [],
  files: [],
};

export function resetMock(): void {
  __mock.panels = [];
  __mock.statusBarItems = [];
  __mock.commands = new Map();
  __mock.activeTextEditor = undefined;
  __mock.workspaceFolders = undefined;
  __mock.inputBoxResult = undefined;
  __mock.settings = {};
  __mock.messages = [];
  __mock.files = [];
}

export const workspace = {
  get workspaceFolders() {
    return __mock.workspaceFolders;
  },
  asRelativePath(uri: Uri): string {
    const root = __mock.workspaceFolders?.[0]?.uri.fsPath ?? "";
    return uri.fsPath.startsWith(`${root}/`) ? uri.fsPath.slice(root.length + 1) : uri.fsPath;
  },
  fs: {
    async readFile(uri: Uri): Promise<Uint8Array> {
      return new Uint8Array(await readFile(uri.fsPath));
    },
    async writeFile(uri: Uri, bytes: Uint8Array): Promise<void> {
      await mkdir(dirname(uri.fsPath), { recursive: true });
      await writeFile(uri.fsPath, bytes);
    },
  },
  async findFiles(): Promise<Uri[]> {
    return __mock.files;
  },
  getConfiguration(section: string) {
    return {
      get<T>(key: string): T | undefined {
        return __mock.settings[`${section}.${key}`] as T | undefined;
      },
    };
  },
  onDidChangeTextDocument() {
    return { dispose: () => {} };
  },
};

export const window = {
  get activeTextEditor() {
    return __mock.activeTextEditor;
  },
  createStatusBarItem(): MockStatusBarItem {
    const item = new MockStatusBarItem();
    __mock.statusBarItems.push(item);
    return item;
  },
  createWebviewPanel(viewType: string, title: string): MockPanel {
    const panel = new MockPanel(viewType, title);
    __mock.panels.push(panel);
    return panel;
  },
  async showInformationMessage(message: string): Promise<undefined> {
    __mock.messages.push(message);
    return undefined;
  },
  async showInputBox(): Promise<string | undefined> {
    return __mock.inputBoxResult;
  },
  async showQuickPick(): Promise<undefined> {
    return undefined;
  },
  onDidChangeActiveTextEditor() {
    return { dispose: () => {} };
  },
  onDidChangeTextEditorSelection() {
    return { dispose: () => {} };
  },
};

export const commands = {
  registerCommand(id: string, handler: (...args: unknown[]) => unknown) {
    __mock.commands.set(id, handler);
    return { dispose: () => __mock.commands.delete(id) };
  },
  async executeCommand(id: string, ...args: unknown[]): Promise<unknown> {
    const handler = __mock.commands.get(id);
    if (!handler) throw new Error(`No command ${id}`);
    return handler(...args);
  },
};
