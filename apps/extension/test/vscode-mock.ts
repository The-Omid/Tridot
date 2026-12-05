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
export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 } as const;

export class EventEmitter<T> {
  private listeners: Array<(value: T) => void> = [];
  readonly event = (listener: (value: T) => void) => {
    this.listeners.push(listener);
    return { dispose: () => {} };
  };
  fire(value: T): void {
    for (const listener of this.listeners) listener(value);
  }
  dispose(): void {
    this.listeners = [];
  }
}

export class ThemeColor {
  constructor(readonly id: string) {}
}

export class FileDecoration {
  constructor(
    readonly badge?: string,
    readonly tooltip?: string,
    readonly color?: ThemeColor,
  ) {}
}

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
  options: unknown = {};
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
    const stateMessage = [...this.messages]
      .reverse()
      .find((m) => (m as { type?: string }).type === "state") as { state?: unknown } | undefined;
    return stateMessage?.state;
  }
}

export class MockWebviewView {
  readonly webview = new MockWebview();
  visible = true;
  shown = 0;
  private disposeListeners: Array<() => void> = [];
  show(): void {
    this.shown++;
  }
  onDidDispose(listener: () => void) {
    this.disposeListeners.push(listener);
    return { dispose: () => {} };
  }
  dispose(): void {
    for (const listener of this.disposeListeners) listener();
  }
}

export class MockWebviewPanel {
  readonly webview = new MockWebview();
  visible = true;
  revealed = 0;
  private disposeListeners: Array<() => void> = [];
  constructor(
    readonly viewType: string,
    readonly title: string,
  ) {}
  reveal(): void {
    this.visible = true;
    this.revealed++;
  }
  onDidDispose(listener: () => void) {
    this.disposeListeners.push(listener);
    return { dispose: () => {} };
  }
  dispose(): void {
    this.visible = false;
    for (const listener of this.disposeListeners) listener();
  }
}

export const __mock: {
  views: MockWebviewView[];
  panels: MockWebviewPanel[];
  viewProviders: Map<string, { resolveWebviewView: (view: MockWebviewView) => void }>;
  decorationProviders: Array<{ provideFileDecoration: (uri: Uri) => unknown }>;
  inlineProviders: Array<{ provideInlineCompletionItems: (...args: unknown[]) => unknown }>;
  statusBarItems: MockStatusBarItem[];
  commands: Map<string, (...args: unknown[]) => unknown>;
  executed: string[];
  activeTextEditor: unknown;
  workspaceFolders: Array<{ uri: Uri; name: string; index: number }> | undefined;
  inputBoxResult: string | undefined;
  settings: Record<string, unknown>;
  messages: string[];
  files: Uri[];
} = {
  views: [],
  panels: [],
  viewProviders: new Map(),
  decorationProviders: [],
  inlineProviders: [],
  statusBarItems: [],
  commands: new Map(),
  executed: [],
  activeTextEditor: undefined,
  workspaceFolders: undefined,
  inputBoxResult: undefined,
  settings: {},
  messages: [],
  files: [],
};

export function resetMock(): void {
  __mock.views = [];
  __mock.panels = [];
  __mock.viewProviders = new Map();
  __mock.decorationProviders = [];
  __mock.statusBarItems = [];
  __mock.commands = new Map();
  __mock.executed = [];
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
      async update(key: string, value: unknown): Promise<void> {
        __mock.settings[`${section}.${key}`] = value;
      },
    };
  },
  onDidChangeTextDocument() {
    return { dispose: () => {} };
  },
  onDidSaveTextDocument() {
    return { dispose: () => {} };
  },
  onDidOpenTextDocument() {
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
  createWebviewPanel(viewType: string, title: string): MockWebviewPanel {
    const panel = new MockWebviewPanel(viewType, title);
    __mock.panels.push(panel);
    return panel;
  },
  registerWebviewViewProvider(
    id: string,
    provider: { resolveWebviewView: (view: MockWebviewView) => void },
  ) {
    __mock.viewProviders.set(id, provider);
    const view = new MockWebviewView();
    __mock.views.push(view);
    provider.resolveWebviewView(view);
    return { dispose: () => __mock.viewProviders.delete(id) };
  },
  registerFileDecorationProvider(provider: { provideFileDecoration: (uri: Uri) => unknown }) {
    __mock.decorationProviders.push(provider);
    return { dispose: () => {} };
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
  onDidSaveTextDocument() {
    return { dispose: () => {} };
  },
  onDidOpenTextDocument() {
    return { dispose: () => {} };
  },
};

export const languages = {
  registerInlineCompletionItemProvider(
    _selector: unknown,
    provider: { provideInlineCompletionItems: (...args: unknown[]) => unknown },
  ) {
    __mock.inlineProviders.push(provider);
    return { dispose: () => __mock.inlineProviders.pop() };
  },
};

export const commands = {
  registerCommand(id: string, handler: (...args: unknown[]) => unknown) {
    __mock.commands.set(id, handler);
    return { dispose: () => __mock.commands.delete(id) };
  },
  async executeCommand(id: string, ...args: unknown[]): Promise<unknown> {
    __mock.executed.push(id);
    const handler = __mock.commands.get(id);
    if (!handler) throw new Error(`No command ${id}`);
    return handler(...args);
  },
};
