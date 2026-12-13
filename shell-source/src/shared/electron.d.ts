/**
 * Local ambient declaration for the Electron subset this shell uses.
 *
 * WHY THIS EXISTS: B0-R reconstructs the shell without installing dependencies
 * (install is out of scope for the reverse batch; see the reverse log). To keep
 * `tsc --noEmit` meaningful we declare exactly the surface we call, with
 * faithful signatures, instead of falling back to `any`.
 *
 * WHEN IT DISAPPEARS: once `electron` is installed as a real dependency, delete
 * this file and let `node_modules/electron/electron.d.ts` win. Any mismatch
 * found at that point is a real defect in this shell — record it in the reverse
 * log rather than weakening the call site.
 *
 * SCOPE DISCIPLINE: add a member here only when this shell actually calls it.
 */

declare module 'electron' {
  export interface Rectangle {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  export interface Display {
    workAreaSize: { width: number; height: number };
  }

  export interface WebContents {
    send(channel: string, ...args: unknown[]): void;
    openDevTools(options?: { mode?: 'detach' | 'right' | 'bottom' | 'undocked' }): void;
    setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' | 'allow' }): void;
    printToPDF(options?: {
      printBackground?: boolean;
      preferCSSPageSize?: boolean;
      pageSize?: 'A4' | 'A3' | 'Letter' | 'Legal' | 'Tabloid';
      landscape?: boolean;
      margins?: { marginType?: 'default' | 'none' | 'printableArea' | 'custom' };
    }): Promise<Buffer>;
    executeJavaScript(code: string): Promise<unknown>;
    on(event: 'did-finish-load', listener: () => void): void;
    on(event: 'did-fail-load', listener: (...args: unknown[]) => void): void;
    on(event: 'will-navigate', listener: (event: { preventDefault(): void }, url: string) => void): void;
    readonly session: Session;
  }

  export interface Session {
    webRequest: unknown;
    setPermissionRequestHandler(handler: ((webContents: WebContents, permission: string, callback: (granted: boolean) => void) => void) | null): void;
  }

  export interface BrowserWindowConstructorOptions {
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    show?: boolean;
    frame?: boolean;
    titleBarStyle?: 'default' | 'hidden' | 'hiddenInset' | 'customButtonsOnHover';
    titleBarOverlay?: boolean | { color?: string; symbolColor?: string; height?: number };
    autoHideMenuBar?: boolean;
    alwaysOnTop?: boolean;
    x?: number;
    y?: number;
    backgroundColor?: string;
    center?: boolean;
    icon?: string;
    webPreferences?: {
      preload?: string;
      contextIsolation?: boolean;
      nodeIntegration?: boolean;
      sandbox?: boolean;
      webSecurity?: boolean;
      minimumFontSize?: number;
    };
  }

  export class BrowserWindow {
    constructor(options?: BrowserWindowConstructorOptions);
    static getAllWindows(): BrowserWindow[];
    static fromWebContents(contents: WebContents): BrowserWindow | null;
    readonly webContents: WebContents;
    isMaximized(): boolean;
    isMinimized(): boolean;
    isVisible(): boolean;
    isDestroyed(): boolean;
    maximize(): void;
    unmaximize(): void;
    minimize(): void;
    restore(): void;
    show(): void;
    hide(): void;
    focus(): void;
    close(): void;
    destroy(): void;
    loadURL(url: string): Promise<void>;
    loadFile(file: string, options?: { hash?: string }): Promise<void>;
    getBounds(): { x: number; y: number; width: number; height: number };
    removeMenu(): void;
    on(event: 'blur', listener: () => void): void;
    on(event: 'maximize' | 'unmaximize', listener: () => void): void;
    on(event: 'close', listener: (event: { preventDefault(): void }) => void): void;
    on(event: 'closed', listener: () => void): void;
  }

  export class Tray {
    constructor(image: NativeImage | string);
    setToolTip(tooltip: string): void;
    setContextMenu(menu: Menu | null): void;
    on(event: 'click' | 'double-click', listener: () => void): void;
    destroy(): void;
  }

  export class Menu {
    static buildFromTemplate(template: Array<{ label?: string; type?: string; click?: () => void }>): Menu;
  }

  export class Notification {
    constructor(options: { title: string; body: string; silent?: boolean });
    static isSupported(): boolean;
    show(): void;
    on(event: 'click' | 'close' | 'failed', listener: () => void): void;
  }

  export interface NativeImage {
    toDataURL(): string;
    toPNG(): Buffer;
    isEmpty(): boolean;
    getSize(): { width: number; height: number };
    resize(options: { width?: number; height?: number }): NativeImage;
  }

  export interface IpcMainInvokeEvent {
    readonly sender: WebContents;
    readonly senderFrame?: { url: string } | null;
  }

  export const app: {
    readonly isPackaged: boolean;
    getName(): string;
    setName(name: string): void;
    getVersion(): string;
    getPath(name: 'userData' | 'appData' | 'documents' | 'temp' | 'logs' | 'home' | 'downloads'): string;
    setPath(name: 'userData', path: string): void;
    setAppUserModelId(id: string): void;
    requestSingleInstanceLock(): boolean;
    quit(): void;
    relaunch(options?: { args?: string[]; execPath?: string }): void;
    exit(code?: number): void;
    focus(): void;
    whenReady(): Promise<void>;
    on(event: 'second-instance', listener: () => void): void;
    on(event: 'before-quit', listener: (event: { preventDefault(): void }) => void): void;
    on(event: 'window-all-closed' | 'will-quit' | 'activate', listener: () => void): void;
  };

  export const globalShortcut: {
    register(accelerator: string, listener: () => void): boolean;
    unregister(accelerator: string): void;
  };

  export const ipcMain: {
    handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown): void;
    removeHandler(channel: string): void;
  };

  export const ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    sendSync(channel: string, ...args: unknown[]): unknown;
    on(channel: string, listener: (event: unknown, payload: unknown) => void): void;
    removeListener(channel: string, listener: (event: unknown, payload: unknown) => void): void;
  };

  export const contextBridge: {
    exposeInMainWorld(key: string, api: unknown): void;
  };

  export const dialog: {
    showOpenDialog(
      window: BrowserWindow | null,
      options: { title?: string; defaultPath?: string; properties?: string[]; filters?: Array<{ name: string; extensions: string[] }> }
    ): Promise<{ canceled: boolean; filePaths: string[] }>;
    showSaveDialog(
      window: BrowserWindow | null,
      options: { title?: string; defaultPath?: string; filters?: Array<{ name: string; extensions: string[] }> }
    ): Promise<{ canceled: boolean; filePath?: string }>;
    showMessageBoxSync(
      window: BrowserWindow | null,
      options: { type?: string; message: string; detail?: string; buttons?: string[]; defaultId?: number; cancelId?: number }
    ): number;
  };

  export const shell: {
    openExternal(url: string): Promise<void>;
    openPath(path: string): Promise<string>;
    showItemInFolder(path: string): void;
  };

  export const clipboard: {
    readImage(): NativeImage;
    writeText(text: string): void;
    readText(): string;
  };

  export const nativeImage: {
    createFromPath(path: string): NativeImage;
    createFromBuffer(buffer: Buffer): NativeImage;
    createFromDataURL(dataUrl: string): NativeImage;
  };

  export const safeStorage: {
    isEncryptionAvailable(): boolean;
    encryptString(plainText: string): Buffer;
    decryptString(encrypted: Buffer): string;
  };

  export const screen: {
    getPrimaryDisplay(): Display;
  };

  export const webUtils: {
    getPathForFile(file: unknown): string;
  };

  export const session: {
    fromPartition(partition: string): Session;
    defaultSession: Session;
  };

  export const net: {
    fetch(url: string, options?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<Response>;
  };
}
