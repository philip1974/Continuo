// BDD: macos-native-integration 第 4 条(main)—— 代理图标 IPC 限发起方窗口 / 它的 popout 子窗、只收绝对路径或 '';
// ⌘ 点击标题的逐级路径菜单照 VSCode provideCustomTitleContextMenu;e2e 不弹原生菜单、不打开 Finder。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type InvokeHandler = (event: { sender: object; senderFrame: unknown }, raw: unknown) => Promise<unknown>;
const electronMock = vi.hoisted(() => ({
  handlers: new Map<string, InvokeHandler>(),
  senderToWindow: new Map<object, unknown>(),
  allWindows: [] as unknown[],
  popup: vi.fn(),
  template: [] as { label: string; click: () => void }[],
  showItemInFolder: vi.fn(),
}));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/tmp'), on: vi.fn() },
  ipcMain: {
    handle: vi.fn((channel: string, handler: InvokeHandler) => {
      electronMock.handlers.set(channel, handler);
    }),
  },
  BrowserWindow: {
    fromWebContents: vi.fn((sender: object) => electronMock.senderToWindow.get(sender) ?? null),
    getAllWindows: vi.fn(() => electronMock.allWindows),
  },
  Menu: {
    buildFromTemplate: vi.fn((template: { label: string; click: () => void }[]) => {
      electronMock.template = template;
      return { popup: electronMock.popup };
    }),
  },
  shell: { showItemInFolder: electronMock.showItemInFolder },
  webContents: { fromFrame: vi.fn() },
}));
vi.mock('../../../electron/main/persistence', () => ({ allocateWindowSeq: vi.fn() }));
vi.mock('../../../electron/main/lib/menu-command', () => ({
  menuCommandTargetWindow: (w: { owner?: unknown }) => w.owner ?? w,
}));

import { registerWindowIpc } from '../../../electron/main/ipc/window.ipc';
import { titlePathEntries, type TitlePathMenuE2eHook } from '../../../electron/main/lib/title-path-menu';
import { unmnemonicLabel } from '../../../electron/main/menu-mnemonic';
import { WINDOW_CHANNELS } from '../../../electron/shared/window-channels';

function fakeWindow(name = '', owner?: unknown) {
  let represented = '';
  return {
    owner,
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, mainFrame: { name } },
    getRepresentedFilename: vi.fn(() => represented),
    setRepresentedFilename: vi.fn((p: string) => {
      represented = p;
    }),
  };
}

const TRUSTED_FRAME = { url: 'file:///app/index.html' };
const sender = {};
const invoke = (channel: string, raw: unknown) =>
  electronMock.handlers.get(channel)!({ sender, senderFrame: TRUSTED_FRAME }, raw) as Promise<{
    ok: boolean;
    data?: unknown;
    code?: string;
  }>;
const realPlatform = process.platform;
const setPlatform = (p: string) => Object.defineProperty(process, 'platform', { value: p, configurable: true });

let main: ReturnType<typeof fakeWindow>;
let popout: ReturnType<typeof fakeWindow>;

beforeEach(() => {
  vi.clearAllMocks();
  setPlatform('darwin');
  electronMock.handlers.clear();
  main = fakeWindow();
  popout = fakeWindow('dock-popout-1', main);
  electronMock.allWindows = [main, popout];
  electronMock.senderToWindow.set(sender, main);
  registerWindowIpc({ createMainWindow: vi.fn(), relaunchApp: vi.fn(), reloadWindow: vi.fn(), rebuildAppMenu: vi.fn(), runHelpAction: vi.fn() });
});
afterEach(() => {
  setPlatform(realPlatform);
  vi.unstubAllEnvs();
  delete (globalThis as { __continuoTitlePathMenu?: unknown }).__continuoTitlePathMenu;
});

describe('标题栏代理图标(window:set-represented-filename)', () => {
  it('设到发起方窗口;带 popoutName → 设到它打开的那个子窗;"" 清除', async () => {
    expect((await invoke(WINDOW_CHANNELS.SET_REPRESENTED_FILENAME, { path: '/ws/a.ts' })).ok).toBe(true);
    expect(main.getRepresentedFilename()).toBe('/ws/a.ts');
    await invoke(WINDOW_CHANNELS.SET_REPRESENTED_FILENAME, { path: '/ws/b.ts', popoutName: 'dock-popout-1' });
    expect(popout.getRepresentedFilename()).toBe('/ws/b.ts');
    expect(main.getRepresentedFilename()).toBe('/ws/a.ts');
    await invoke(WINDOW_CHANNELS.SET_REPRESENTED_FILENAME, { path: '' });
    expect(main.getRepresentedFilename()).toBe('');
  });

  it('相对路径 / 多余字段 → 拒绝;其它平台 no-op', async () => {
    expect((await invoke(WINDOW_CHANNELS.SET_REPRESENTED_FILENAME, { path: 'a.ts' })).ok).toBe(false);
    expect((await invoke(WINDOW_CHANNELS.SET_REPRESENTED_FILENAME, { path: '/a', x: 1 })).ok).toBe(false);
    setPlatform('linux');
    expect((await invoke(WINDOW_CHANNELS.SET_REPRESENTED_FILENAME, { path: '/ws/a.ts' })).ok).toBe(true);
    expect(main.setRepresentedFilename).not.toHaveBeenCalled();
  });
});

describe('⌘ 点击标题的逐级路径菜单', () => {
  it('文件在最上,往下逐级到 /;目录项显示其下一级(同 VSCode)', () => {
    expect(titlePathEntries('/Users/me/proj/a.ts')).toEqual([
      { label: 'a.ts', reveal: '/Users/me/proj/a.ts' },
      { label: 'proj', reveal: '/Users/me/proj/a.ts' },
      { label: 'me', reveal: '/Users/me/proj' },
      { label: 'Users', reveal: '/Users/me' },
      { label: '/', reveal: '/Users' },
    ]);
    expect(titlePathEntries('untitled:Untitled-1')).toEqual([]);
  });

  it('window:show-title-path-menu 用发起方窗口的代理文件弹原生菜单,点一级 = 在 Finder 中显示', async () => {
    vi.stubEnv('CONTINUO_E2E', '');
    expect(await invoke(WINDOW_CHANNELS.SHOW_TITLE_PATH_MENU, {})).toEqual({ ok: true, data: false });
    main.setRepresentedFilename('/ws/a.ts');
    expect(await invoke(WINDOW_CHANNELS.SHOW_TITLE_PATH_MENU, {})).toEqual({ ok: true, data: true });
    expect(electronMock.popup).toHaveBeenCalledWith({ window: main });
    expect(electronMock.template.map((m) => m.label)).toEqual(['a.ts', 'ws', '/']);
    electronMock.template[1]!.click();
    expect(electronMock.showItemInFolder).toHaveBeenCalledWith('/ws/a.ts');
  });

  // 第 307 轮 B 组:Electron mac 菜单标签经 Chromium FixUpWindowsStyleLabel(单个 & 被删,&& → &);VSCode 路径标签走 unmnemonicLabel
  it('文件 / 目录名里的 & 转义成 &&(原生菜单显示为 &,不被吞)', async () => {
    vi.stubEnv('CONTINUO_E2E', '');
    main.setRepresentedFilename('/ws/R&D/a&b.ts');
    expect(await invoke(WINDOW_CHANNELS.SHOW_TITLE_PATH_MENU, {})).toEqual({ ok: true, data: true });
    expect(electronMock.template.map((m) => m.label)).toEqual(['a&&b.ts', 'R&&D', 'ws', '/']);
    electronMock.template[0]!.click();
    expect(electronMock.showItemInFolder).toHaveBeenCalledWith('/ws/R&D/a&b.ts');
  });

  it('unmnemonicLabel:每个 & → &&(VSCode labels.ts unmnemonicLabel)', () => {
    expect(unmnemonicLabel('a&b && c')).toBe('a&&b &&&& c');
    expect(unmnemonicLabel('plain')).toBe('plain');
  });

  it('e2e:不弹原生菜单、不打开 Finder,菜单项与点击记到钩子', async () => {
    vi.stubEnv('CONTINUO_E2E', '1');
    main.setRepresentedFilename('/ws/a.ts');
    expect(await invoke(WINDOW_CHANNELS.SHOW_TITLE_PATH_MENU, {})).toEqual({ ok: true, data: true });
    expect(electronMock.popup).not.toHaveBeenCalled();
    const hook = (globalThis as { __continuoTitlePathMenu?: TitlePathMenuE2eHook }).__continuoTitlePathMenu!;
    expect(hook.last?.map((e) => e.label)).toEqual(['a.ts', 'ws', '/']);
    expect(hook.click(2)).toBe(true);
    expect(hook.revealed).toEqual(['/ws']);
    expect(electronMock.showItemInFolder).not.toHaveBeenCalled();
  });

  it('其它平台不弹', async () => {
    setPlatform('win32');
    main.setRepresentedFilename('/ws/a.ts');
    expect(await invoke(WINDOW_CHANNELS.SHOW_TITLE_PATH_MENU, {})).toEqual({ ok: true, data: false });
    expect(electronMock.popup).not.toHaveBeenCalled();
  });
});
