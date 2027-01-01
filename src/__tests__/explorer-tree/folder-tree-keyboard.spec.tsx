// @vitest-environment jsdom
// 文件树键盘操作(对齐 VSCode Explorer):焦点在树内时
//   - Enter:文件 → 打开(与单击同一 openFileByPath),打开成功后焦点进编辑器(VSCode explorer.openAndPassFocus);
//     目录 → 切换展开
//   - 方向键 / Home / End:选中跟随焦点(VSCode 列表 selectionNavigation)
//   - Delete(mac 另有 ⌘⌫):移到废纸篓,与右键「移到废纸篓」同一 onTrash;多选时作用于整组;
//     删除前弹确认(VSCode explorer.confirmDelete 默认开,初始焦点在「移到废纸篓」:可恢复,回车即执行),按住不放的自动重复不连删
//   - 未显示隐藏文件时,方向键 / Home / End 不会把焦点 / 选中落到看不见的 . 开头项(删不到它们)
//   - mod+C / mod+X / mod+V(mac ⌘、其它 Ctrl):与右键剪切 / 复制 / 粘贴同一实现;粘贴落点 = 焦点目录或焦点文件的父目录
//   - 键入字母:跳到名称以已键入前缀开头的下一项(VSCode type-to-navigate)
//   - Shift+F10 / 菜单键:打开焦点行的右键菜单(多选作用于整组),Esc 关闭后焦点回该行
//   - 重命名输入框内的按键不触发上述任何动作
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  openFileByPath: null as null | ((p: string) => Promise<{ ok: true }>),
  editorFile: null as null | { openFileByPath: (p: string) => Promise<{ ok: true }> },
  settings: {} as Record<string, unknown>,
  openDroppedFiles: null as null | ((paths: readonly string[], groupId?: string) => Promise<void>),
  header: null as null | { onCollapseAll: () => void },
}));

const entries: FileEntry[] = [
  { path: '/work/alpha', name: 'alpha', isDirectory: true },
  { path: '/work/beta.ts', name: 'beta.ts', isDirectory: false },
  { path: '/work/bravo.ts', name: 'bravo.ts', isDirectory: false },
  { path: '/work/charlie.ts', name: 'charlie.ts', isDirectory: false },
];
const fsTree = new Map<string, FileEntry[]>([
  ['/work', entries],
  ['/work/alpha', [{ path: '/work/alpha/inner.ts', name: 'inner.ts', isDirectory: false }]],
]);

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
      move: vi.fn(async (_s: string, d: string) => ({ ok: true, data: d })),
      copy: vi.fn(async (_s: string, d: string) => ({ ok: true, data: d })),
      trash: vi.fn(async () => ({ ok: true, data: undefined })),
      reveal: vi.fn(),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn(() => vi.fn()),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn(() => vi.fn()),
    },
    terminal: { create: vi.fn() },
  },
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number }) => ({
    getTotalSize: () => opts.count * 28,
    getVirtualItems: () =>
      Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => h.editorFile,
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (key: string, fallback: unknown) => (key in h.settings ? h.settings[key] : fallback),
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
// 记下标题栏按钮的回调(「全部折叠」)
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({
  ExplorerHeader: (p: { onCollapseAll: () => void }) => {
    h.header = p;
    return null;
  },
}));
// 多选 Enter 依次打开多个文件(VSCode openEditors)走 openDroppedFiles:只记调用
vi.mock('@/shell/dock/explorer-editor-drop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../shell/dock/explorer-editor-drop')>()),
  openDroppedFiles: (paths: readonly string[], groupId?: string) => h.openDroppedFiles!(paths, groupId),
}));

import { coApi } from '@/lib/co-api';
import { useEditorStore } from '../../stores/editor.store';
import { registerEditorFocus } from '../../panels/Editor/editor-focus-registry';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';

const row = (container: HTMLElement, p: string) =>
  container.querySelector(`[title="${p}"]`) as HTMLElement | null;

let originalPlatform: PropertyDescriptor | undefined;
function setPlatform(p: string): void {
  Object.defineProperty(window.navigator, 'platform', { value: p, configurable: true });
}

async function mount() {
  // 同真实侧栏:树在 <aside role="none"> 里(空白判定不能把祖先的 role="none" 当成行)
  const r = render(<FolderTree root="/work" />, {
    wrapper: ({ children }: { children: React.ReactNode }) => <aside role="none">{children}</aside>,
  });
  await waitFor(() => expect(row(r.container, '/work/beta.ts')).not.toBeNull());
  return r;
}

/** 单击某行(聚焦 + 选中),再在该行上按键。 */
async function focusRow(container: HTMLElement, p: string) {
  act(() => {
    fireEvent.click(row(container, p)!);
  });
  await waitFor(() => expect(row(container, p)!.getAttribute('tabindex')).toBe('0'));
}

function key(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyDown(el, init);
  });
}
function keyUp(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyUp(el, init);
  });
}

// Windows(本文件默认 Win32)为「回收站 / Recycle Bin」,mac 用例为「废纸篓 / Trash」(VSCode isWindows 选文案)
const TRASH_LABEL = /^(移到废纸篓|Move to Trash|移到回收站|Move to Recycle Bin)$/;
const CANCEL_LABEL = /^(取消|Cancel)$/;

/** 删除确认框弹出后点「移到废纸篓」。 */
async function confirmTrash(): Promise<HTMLElement> {
  const dialog = await screen.findByRole('alertdialog');
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: TRASH_LABEL }));
  });
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  return dialog;
}

beforeEach(() => {
  originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
  setPlatform('Win32');
  h.openFileByPath = vi.fn(async () => ({ ok: true as const }));
  h.editorFile = { openFileByPath: h.openFileByPath };
  h.openDroppedFiles = vi.fn(async () => {});
  vi.mocked(coApi.fs.trash).mockClear();
  vi.mocked(coApi.fs.copy).mockClear();
  h.settings = {};
  useExplorerStore.setState({ expandedPaths: new Set() });
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
  // 活动编辑器是全局 store:上一用例打开的文件若留着,本用例挂载时 autoReveal 会去定位它,与用例自己的点击 / 按键竞争
  useEditorStore.setState({ activeTabId: null });
});
afterEach(() => {
  cleanup();
  if (originalPlatform) Object.defineProperty(window.navigator, 'platform', originalPlatform);
  else delete (window.navigator as { platform?: string }).platform;
});

describe('FolderTree · Enter 打开 / 切换展开', () => {
  it('焦点在文件上按 Enter → 打开该文件', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    vi.mocked(h.openFileByPath!).mockClear();
    key(row(container, '/work/beta.ts')!, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledWith('/work/beta.ts', { preview: false, onSuperseded: expect.any(Function) }));
  });

  it('Enter 打开文件成功 → 焦点交给编辑器(VSCode explorer.openAndPassFocus)', async () => {
    h.openFileByPath = vi.fn(async (p: string) => {
      useEditorStore.setState({ activeTabId: p });
      return { ok: true as const };
    });
    h.editorFile = { openFileByPath: h.openFileByPath };
    const focusEditor = vi.fn();
    const unregister = registerEditorFocus('/work/beta.ts', focusEditor);
    try {
      const { container } = await mount();
      await focusRow(container, '/work/beta.ts');
      // 单击打开(预览)不请求聚焦编辑器
      await new Promise((r) => setTimeout(r, 50));
      expect(focusEditor).not.toHaveBeenCalled();
      key(row(container, '/work/beta.ts')!, { key: 'Enter', code: 'Enter' });
      await waitFor(() => expect(focusEditor).toHaveBeenCalledTimes(1));
    } finally {
      unregister();
    }
  });

  it('↓ 后立即 Enter:焦点交给编辑器后,↓ 的延后聚焦(库 updateDomFocus 定时器)不再把焦点拉回树行', async () => {
    h.openFileByPath = vi.fn(async (p: string) => {
      useEditorStore.setState({ activeTabId: p });
      return { ok: true as const };
    });
    h.editorFile = { openFileByPath: h.openFileByPath };
    const editor = document.createElement('textarea');
    document.body.appendChild(editor);
    const focusEditor = vi.fn(() => editor.focus());
    const unregister = registerEditorFocus('/work/bravo.ts', focusEditor);
    // 编辑器下一帧获焦同步执行:编辑器获焦早于 ↓ 的延后聚焦(真机 ~16ms 对 20ms,连按时编辑器先获焦)
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 0;
    });
    try {
      const { container } = await mount();
      await focusRow(container, '/work/beta.ts');
      await new Promise((r) => setTimeout(r, 50));
      const beta = row(container, '/work/beta.ts')!;
      act(() => beta.focus());
      key(beta, { key: 'ArrowDown', code: 'ArrowDown' });
      // DOM 焦点仍在 beta 行(延后聚焦未到点),按键落在它上面;树焦点项已是 bravo
      expect(document.activeElement).toBe(beta);
      key(beta, { key: 'Enter', code: 'Enter' });
      await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledWith('/work/bravo.ts', { preview: false, onSuperseded: expect.any(Function) }));
      await waitFor(() => expect(focusEditor).toHaveBeenCalled());
      // 超过库的轮询上限(500ms)
      await new Promise((r) => setTimeout(r, 600));
      expect(document.activeElement).toBe(editor);
    } finally {
      raf.mockRestore();
      unregister();
      editor.remove();
    }
  });

  it('Enter 后读盘期间焦点被用户移到别处的输入框(⇧⌘F 搜索框)→ 打开后不抢回(焦点意图在按键那一刻记)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.mocked(h.openFileByPath!).mockImplementation(async (p: string) => {
      await gate;
      useEditorStore.setState({ activeTabId: p });
      return { ok: true as const };
    });
    const search = document.createElement('input');
    document.body.appendChild(search);
    const focusEditor = vi.fn();
    const unregister = registerEditorFocus('/work/beta.ts', focusEditor);
    try {
      key(row(container, '/work/beta.ts')!, { key: 'Enter', code: 'Enter' });
      search.focus();
      release();
      await waitFor(() => expect(useEditorStore.getState().activeTabId).toBe('/work/beta.ts'));
      await new Promise((r) => setTimeout(r, 50));
      expect(focusEditor).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(search);
    } finally {
      unregister();
      search.remove();
    }
  });

  it('Enter 打开文件失败 → 焦点留在树里,不请求聚焦编辑器', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    // 组件已挂载:改同一个 mock 的实现(换新函数不会被已渲染的回调看到)
    vi.mocked(h.openFileByPath!).mockClear();
    vi.mocked(h.openFileByPath!).mockImplementation(
      async () => ({ ok: false, code: 'FS_ENOENT', message: 'gone' }) as unknown as { ok: true },
    );
    useEditorStore.setState({ activeTabId: '/work/beta.ts' });
    const focusEditor = vi.fn();
    const unregister = registerEditorFocus('/work/beta.ts', focusEditor);
    try {
      key(row(container, '/work/beta.ts')!, { key: 'Enter', code: 'Enter' });
      await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledWith('/work/beta.ts', { preview: false, onSuperseded: expect.any(Function) }));
      await new Promise((r) => setTimeout(r, 50));
      expect(focusEditor).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it('焦点在目录上按 Enter → 展开,再按 → 折叠,不打开文件', async () => {
    const { container } = await mount();
    // 键盘把焦点移到目录(不经单击:单击目录本身会切换展开)
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0'));
    vi.mocked(h.openFileByPath!).mockClear();
    key(row(container, '/work/alpha')!, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('aria-expanded')).toBe('true'));
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).not.toBeNull());
    key(row(container, '/work/alpha')!, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('aria-expanded')).toBe('false'));
    expect(h.openFileByPath).not.toHaveBeenCalled();
  });

  it('多选时 Enter → 打开选中的全部文件(VSCode explorer.openAndPassFocus 用 getContext(true)),选中不变', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true'));
    vi.mocked(h.openFileByPath!).mockClear();
    key(row(container, '/work/charlie.ts')!, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(h.openDroppedFiles).toHaveBeenCalledTimes(1));
    expect(vi.mocked(h.openDroppedFiles!).mock.calls[0]![0]).toEqual(['/work/beta.ts', '/work/charlie.ts']);
    expect(vi.mocked(h.openDroppedFiles!).mock.calls[0]![1]).toBeUndefined();
    expect(h.openFileByPath).not.toHaveBeenCalled();
    expect(row(container, '/work/beta.ts')!.getAttribute('aria-selected')).toBe('true');
    expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true');
  });

  it('多选里有文件夹:Enter 只打开其中的文件', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    for (const p of ['/work/alpha', '/work/bravo.ts']) {
      act(() => {
        fireEvent.click(row(container, p)!, { ctrlKey: true });
      });
      await waitFor(() => expect(row(container, p)!.getAttribute('aria-selected')).toBe('true'));
    }
    key(row(container, '/work/bravo.ts')!, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(h.openDroppedFiles).toHaveBeenCalledTimes(1));
    expect(vi.mocked(h.openDroppedFiles!).mock.calls[0]![0]).toEqual(['/work/beta.ts', '/work/bravo.ts']);
  });
});

// VSCode 资源管理器不开 selectionNavigation(listCommands updateFocus):↑ / ↓ / Home / End 只移焦点,选中不变
const selectedPaths = (container: HTMLElement): string[] =>
  [...container.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((el) => el.getAttribute('title')!);

describe('FolderTree · 方向键只移焦点(选中不变)', () => {
  it('ArrowDown / End / Home 移动焦点,选中仍是单击的项', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('0'));
    expect(selectedPaths(container)).toEqual(['/work/beta.ts']);
    keyUp(row(container, '/work/bravo.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    key(row(container, '/work/bravo.ts')!, { key: 'End', code: 'End' });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0'));
    keyUp(row(container, '/work/charlie.ts')!, { key: 'End', code: 'End' });
    key(row(container, '/work/charlie.ts')!, { key: 'Home', code: 'Home' });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0'));
    expect(selectedPaths(container)).toEqual(['/work/beta.ts']);
  });

  it('⌘ 多选两项后 ↓:仍两项选中;Delete 作用于选中集(VSCode getContext:选中 > 1 不论焦点)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    act(() => {
      fireEvent.click(row(container, '/work/bravo.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(selectedPaths(container)).toEqual(['/work/beta.ts', '/work/bravo.ts']));
    key(row(container, '/work/bravo.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0'));
    keyUp(row(container, '/work/charlie.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    expect(selectedPaths(container)).toEqual(['/work/beta.ts', '/work/bravo.ts']);
    key(row(container, '/work/charlie.ts')!, { key: 'Delete', code: 'Delete' });
    await confirmTrash();
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledTimes(2));
    expect(vi.mocked(coApi.fs.trash).mock.calls.map((c) => c[0]).sort()).toEqual(['/work/beta.ts', '/work/bravo.ts']);
  });

  it('单选后 ↓ 到别的项再 Delete:作用于焦点项(焦点不在选中里)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('0'));
    keyUp(row(container, '/work/bravo.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    key(row(container, '/work/bravo.ts')!, { key: 'Delete', code: 'Delete' });
    await confirmTrash();
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledWith('/work/bravo.ts'));
    expect(coApi.fs.trash).toHaveBeenCalledTimes(1);
  });
});

// VSCode list.expandSelectionDown / Up(listCommands expandMultiSelection,含 microsoft/vscode#352020)
describe('FolderTree · ⇧↑ / ⇧↓ 扩选', () => {
  it('↓ 把焦点移出选区后 ⇧↓:新选区从原焦点开始(bravo、charlie),原选中的 beta 不再选中', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('0'));
    keyUp(row(container, '/work/bravo.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    key(row(container, '/work/bravo.ts')!, { key: 'Shift', code: 'ShiftLeft', shiftKey: true });
    key(row(container, '/work/bravo.ts')!, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0'));
    expect(selectedPaths(container)).toEqual(['/work/bravo.ts', '/work/charlie.ts']);
    // ⇧↑ 回到选区内:收缩
    keyUp(row(container, '/work/charlie.ts')!, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    key(row(container, '/work/charlie.ts')!, { key: 'ArrowUp', code: 'ArrowUp', shiftKey: true });
    await waitFor(() => expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('0'));
    expect(selectedPaths(container)).toEqual(['/work/bravo.ts']);
  });

  it('按住 ⇧↓(自动重复的 keydown)连续扩选', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'Shift', code: 'ShiftLeft', shiftKey: true });
    key(row(container, '/work/beta.ts')!, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    await waitFor(() => expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('0'));
    key(row(container, '/work/bravo.ts')!, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: true, repeat: true });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0'));
    expect(selectedPaths(container)).toEqual(['/work/beta.ts', '/work/bravo.ts', '/work/charlie.ts']);
    keyUp(row(container, '/work/charlie.ts')!, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    key(row(container, '/work/charlie.ts')!, { key: 'ArrowUp', code: 'ArrowUp', shiftKey: true });
    key(row(container, '/work/charlie.ts')!, { key: 'ArrowUp', code: 'ArrowUp', shiftKey: true, repeat: true });
    await waitFor(() => expect(row(container, '/work/beta.ts')!.getAttribute('tabindex')).toBe('0'));
    expect(selectedPaths(container)).toEqual(['/work/beta.ts']);
  });
});

// VSCode listCommands navigate():list.focusDown / Up / PageDown / PageUp / First / Last、list.collapse 到父项、list.expand 到
// 第一个子项之后 setAnchor(新焦点);expandMultiSelection(⇧↑ / ⇧↓)与键入跳转(TypeNavigationController)不动锚点。
describe('FolderTree · 键盘移焦点后 Shift+单击的锚点', () => {
  const shiftClick = (container: HTMLElement, p: string) =>
    act(() => {
      fireEvent.click(row(container, p)!, { shiftKey: true });
    });

  it('↓ 后 ⇧↓ 开出新选区,再 Shift+单击:范围从 ↓ 落到的项起(不是最初单击的项)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('0'));
    keyUp(row(container, '/work/bravo.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    key(row(container, '/work/bravo.ts')!, { key: 'Shift', code: 'ShiftLeft', shiftKey: true });
    key(row(container, '/work/bravo.ts')!, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    await waitFor(() => expect(selectedPaths(container)).toEqual(['/work/bravo.ts', '/work/charlie.ts']));
    keyUp(row(container, '/work/charlie.ts')!, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    // 锚点 bravo:范围 beta..bravo,并上锚点所在连续段以外的已选项(无)
    shiftClick(container, '/work/beta.ts');
    await waitFor(() => expect(selectedPaths(container)).toEqual(['/work/beta.ts', '/work/bravo.ts']));
  });

  // 以下几例原选中的项与新锚点不相连:VSCode changeSelection 保留锚点所在连续段以外的已选项(relativeComplement),
  // 范围只从新锚点起(旧实现从最初单击的项起,把中间的行也选进来)
  it('单击后 ↓ ↓ 再 Shift+单击:范围从新焦点到被点项,中间未经过的行不选', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/alpha');
    key(row(container, '/work/alpha')!, { key: 'ArrowDown', code: 'ArrowDown' });
    keyUp(row(container, '/work/alpha')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')!.getAttribute('tabindex')).toBe('0'));
    key(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(row(container, '/work/beta.ts')!.getAttribute('tabindex')).toBe('0'));
    shiftClick(container, '/work/charlie.ts');
    await waitFor(() =>
      expect(selectedPaths(container)).toEqual(['/work/alpha', '/work/beta.ts', '/work/bravo.ts', '/work/charlie.ts']),
    );
  });

  it('End / Home 之后锚点在新焦点', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'End', code: 'End' });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0'));
    keyUp(row(container, '/work/charlie.ts')!, { key: 'End', code: 'End' });
    shiftClick(container, '/work/bravo.ts');
    await waitFor(() =>
      expect(selectedPaths(container)).toEqual(['/work/beta.ts', '/work/bravo.ts', '/work/charlie.ts']),
    );
    key(row(container, '/work/bravo.ts')!, { key: 'Home', code: 'Home' });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0'));
    shiftClick(container, '/work/beta.ts');
    await waitFor(() => expect(selectedPaths(container)).toEqual(['/work/alpha', '/work/beta.ts']));
  });

  it('PageDown 之后锚点在新焦点', async () => {
    const { container } = await mount();
    const scroller = container.querySelector('[role="tree"]')!.parentElement!;
    Object.defineProperty(scroller, 'clientHeight', { value: 28 * 2, configurable: true });
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'PageDown', code: 'PageDown' });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0'));
    keyUp(row(container, '/work/charlie.ts')!, { key: 'PageDown', code: 'PageDown' });
    shiftClick(container, '/work/bravo.ts');
    await waitFor(() =>
      expect(selectedPaths(container)).toEqual(['/work/beta.ts', '/work/bravo.ts', '/work/charlie.ts']),
    );
  });

  it('← 到父目录 / → 到第一个子项之后锚点在新焦点;→ 只展开时锚点不变', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    keyUp(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0'));
    key(row(container, '/work/alpha')!, { key: 'ArrowRight', code: 'ArrowRight' });
    keyUp(row(container, '/work/alpha')!, { key: 'ArrowRight', code: 'ArrowRight' });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).not.toBeNull());
    key(row(container, '/work/alpha')!, { key: 'ArrowRight', code: 'ArrowRight' });
    keyUp(row(container, '/work/alpha')!, { key: 'ArrowRight', code: 'ArrowRight' });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')!.getAttribute('tabindex')).toBe('0'));
    shiftClick(container, '/work/bravo.ts');
    await waitFor(() =>
      expect(selectedPaths(container)).toEqual(['/work/alpha/inner.ts', '/work/beta.ts', '/work/bravo.ts']),
    );
    key(row(container, '/work/bravo.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    keyUp(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    key(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    keyUp(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')!.getAttribute('tabindex')).toBe('0'));
    key(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowLeft', code: 'ArrowLeft' });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0'));
    keyUp(row(container, '/work/alpha')!, { key: 'ArrowLeft', code: 'ArrowLeft' });
    shiftClick(container, '/work/beta.ts');
    await waitFor(() =>
      expect(selectedPaths(container)).toEqual(['/work/alpha', '/work/alpha/inner.ts', '/work/beta.ts']),
    );
  });

  it('键入跳转不动锚点(VSCode TypeNavigationController 只 setFocus)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'c', code: 'KeyC' });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0'));
    keyUp(row(container, '/work/charlie.ts')!, { key: 'c', code: 'KeyC' });
    shiftClick(container, '/work/bravo.ts');
    await waitFor(() => expect(selectedPaths(container)).toEqual(['/work/beta.ts', '/work/bravo.ts']));
  });
});

// VSCode filesExplorer.cancelCut(有剪切项时 Esc,权重高于 list.clear)与 list.clear(清选中与锚点)。
// 刻意差异:单选时不清焦点(headless-tree 无「无焦点」状态,清空会把首项当焦点)。查找条打开时 Esc 先关查找条(folder-tree-find)。
describe('FolderTree · Esc(取消剪切 / 清除选中)', () => {
  it('有剪切项:Esc 取消剪切(灰显去掉),选中不变;再按 Esc 清除选中', async () => {
    setPlatform('MacIntel');
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'x', code: 'KeyX', metaKey: true });
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: 'cut', paths: ['/work/beta.ts'] });
    await waitFor(() => expect(row(container, '/work/beta.ts')!.className).toContain('opacity-50'));
    keyUp(row(container, '/work/beta.ts')!, { key: 'Meta', code: 'MetaLeft' });
    const esc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
    act(() => {
      row(container, '/work/beta.ts')!.dispatchEvent(esc);
    });
    expect(esc.defaultPrevented).toBe(true);
    expect(useExplorerClipboardStore.getState().kind).toBeNull();
    await waitFor(() => expect(row(container, '/work/beta.ts')!.className).not.toContain('opacity-50'));
    expect(selectedPaths(container)).toEqual(['/work/beta.ts']);
    key(row(container, '/work/beta.ts')!, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(selectedPaths(container)).toEqual([]));
    expect(row(container, '/work/beta.ts')!.getAttribute('tabindex')).toBe('0'); // 焦点留在原处
  });

  it('复制(非剪切)不被 Esc 清掉;多选 Esc 清除全部选中', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(selectedPaths(container)).toEqual(['/work/beta.ts', '/work/charlie.ts']));
    useExplorerClipboardStore.getState().set('copy', ['/work/bravo.ts']);
    key(row(container, '/work/charlie.ts')!, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(selectedPaths(container)).toEqual([]));
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: 'copy', paths: ['/work/bravo.ts'] });
  });
});

// VSCode listWidget MouseController.onViewPointer:点到没有行的地方 → setFocus([]) / setSelection([]) / setAnchor(undefined);
// 多选列表 aria-multiselectable="true"。刻意差异:焦点留在原处(同 Esc)。
describe('FolderTree · 空白处单击清除选中;多选树语义', () => {
  it('单击行下方空白:选中清空;树带 aria-multiselectable', async () => {
    const { container } = await mount();
    expect(container.querySelector('[role="tree"]')!.getAttribute('aria-multiselectable')).toBe('true');
    await focusRow(container, '/work/beta.ts');
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(selectedPaths(container)).toEqual(['/work/beta.ts', '/work/charlie.ts']));
    const scroller = container.querySelector('[role="tree"]')!.parentElement!;
    act(() => {
      fireEvent.click(scroller);
    });
    await waitFor(() => expect(selectedPaths(container)).toEqual([]));
  });

  it('行下方空白处右键:焦点进树的焦点行(VSCode 列表含空白区),根菜单关闭后还原到它', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    act(() => (document.activeElement as HTMLElement).blur());
    const scroller = container.querySelector('[role="tree"]')!.parentElement!;
    act(() => {
      fireEvent.contextMenu(scroller);
    });
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(document.activeElement).toBe(row(container, '/work/beta.ts'));
  });

  it('单击行本身不算空白(选中照常)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    act(() => {
      fireEvent.click(row(container, '/work/beta.ts')!.querySelector('span') ?? row(container, '/work/beta.ts')!);
    });
    expect(selectedPaths(container)).toEqual(['/work/beta.ts']);
  });
});

describe('FolderTree · →(VSCode list.expand:叶子上无动作)', () => {
  it('文件上按 → → 焦点与选中都不动(不移到下一行)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'ArrowRight', code: 'ArrowRight' });
    await new Promise((r) => setTimeout(r, 30));
    expect(row(container, '/work/beta.ts')!.getAttribute('tabindex')).toBe('0');
    expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('-1');
    expect(row(container, '/work/beta.ts')!.getAttribute('aria-selected')).toBe('true');
  });

  it('折叠的目录上 → 展开(焦点不动);再按 → 焦点到第一个子项', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    keyUp(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0'));
    key(row(container, '/work/alpha')!, { key: 'ArrowRight', code: 'ArrowRight' });
    keyUp(row(container, '/work/alpha')!, { key: 'ArrowRight', code: 'ArrowRight' });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).not.toBeNull());
    expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0');
    key(row(container, '/work/alpha')!, { key: 'ArrowRight', code: 'ArrowRight' });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')!.getAttribute('tabindex')).toBe('0'));
  });
});

describe('FolderTree · PageDown / PageUp(VSCode list.focusPageDown / focusPageUp)', () => {
  it('PageDown → 先到可视区末行;再按 → 滚一页到新一页末行;PageUp → 首个完整可见行;只移焦点,不交给浏览器再滚一次', async () => {
    const { container } = await mount();
    // 可视高度 = 2 行(行高 FILE_ROW_HEIGHT = 28);行:alpha / beta.ts / bravo.ts / charlie.ts
    const scroller = container.querySelector('[role="tree"]')!.parentElement!;
    Object.defineProperty(scroller, 'clientHeight', { value: 28 * 2, configurable: true });
    // 键盘把焦点移到 alpha(单击目录会展开它)
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    keyUp(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0'));

    const down = new KeyboardEvent('keydown', { key: 'PageDown', code: 'PageDown', bubbles: true, cancelable: true });
    act(() => {
      row(container, '/work/alpha')!.dispatchEvent(down);
    });
    expect(down.defaultPrevented).toBe(true);
    await waitFor(() => expect(row(container, '/work/beta.ts')!.getAttribute('tabindex')).toBe('0'));
    expect(scroller.scrollTop).toBe(0);
    keyUp(row(container, '/work/beta.ts')!, { key: 'PageDown', code: 'PageDown' });

    key(row(container, '/work/beta.ts')!, { key: 'PageDown', code: 'PageDown' });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0'));
    expect(scroller.scrollTop).toBe(56);
    keyUp(row(container, '/work/charlie.ts')!, { key: 'PageDown', code: 'PageDown' });

    key(row(container, '/work/charlie.ts')!, { key: 'PageUp', code: 'PageUp' });
    await waitFor(() => expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('0'));
    // 只移焦点:选中仍是单击的 beta.ts(VSCode focusPageDown / focusPageUp 不改选中)
    expect(selectedPaths(container)).toEqual(['/work/beta.ts']);
  });

  it('Shift+PageDown 不处理(VSCode 无此绑定)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    const ev = new KeyboardEvent('keydown', { key: 'PageDown', code: 'PageDown', shiftKey: true, bubbles: true, cancelable: true });
    act(() => {
      row(container, '/work/beta.ts')!.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(false);
    expect(row(container, '/work/beta.ts')!.getAttribute('tabindex')).toBe('0');
  });
});

describe('FolderTree · 删除 / 剪切 / 复制 / 粘贴热键(与右键菜单同一实现)', () => {
  it('Delete → 焦点项移到废纸篓,焦点与选中移到下一项', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/bravo.ts');
    key(row(container, '/work/bravo.ts')!, { key: 'Delete', code: 'Delete' });
    await confirmTrash();
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledWith('/work/bravo.ts'));
    expect(coApi.fs.trash).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true'));
  });

  it('多选(Ctrl+单击)后 Delete → 整组移到废纸篓', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true'));
    key(row(container, '/work/charlie.ts')!, { key: 'Delete', code: 'Delete' });
    await confirmTrash();
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledTimes(2));
    expect(vi.mocked(coApi.fs.trash).mock.calls.map((c) => c[0]).sort()).toEqual([
      '/work/beta.ts',
      '/work/charlie.ts',
    ]);
  });

  /** 单击 beta → Ctrl+单击 bravo、charlie → 再 Ctrl+单击 charlie 取消:选中 {beta, bravo},焦点留在刚取消选中的 charlie。 */
  async function deselectFocused(container: HTMLElement): Promise<void> {
    await focusRow(container, '/work/beta.ts');
    for (const p of ['/work/bravo.ts', '/work/charlie.ts']) {
      act(() => {
        fireEvent.click(row(container, p)!, { ctrlKey: true });
      });
      await waitFor(() => expect(row(container, p)!.getAttribute('aria-selected')).toBe('true'));
    }
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('false'));
    expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0');
  }

  it('Ctrl+单击取消选中后焦点项不在选中集里:Delete 作用于选中集(VSCode getContext(true):选中 > 1 忽略焦点),焦点留在原处', async () => {
    const { container } = await mount();
    await deselectFocused(container);
    key(row(container, '/work/charlie.ts')!, { key: 'Delete', code: 'Delete' });
    const dialog = await confirmTrash();
    expect(dialog.textContent).not.toMatch(/charlie\.ts/);
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledTimes(2));
    expect(vi.mocked(coApi.fs.trash).mock.calls.map((c) => c[0]).sort()).toEqual(['/work/beta.ts', '/work/bravo.ts']);
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true'));
    expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0');
  });

  it('Ctrl+单击取消选中后:Ctrl+C / Ctrl+X 作用于选中集;右键焦点项仍只作用于它自己(VSCode 右键按右键项)', async () => {
    const { container, findByText } = await mount();
    await deselectFocused(container);
    key(row(container, '/work/charlie.ts')!, { key: 'c', code: 'KeyC', ctrlKey: true });
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: 'copy', paths: ['/work/beta.ts', '/work/bravo.ts'] });
    key(row(container, '/work/charlie.ts')!, { key: 'x', code: 'KeyX', ctrlKey: true });
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: 'cut', paths: ['/work/beta.ts', '/work/bravo.ts'] });
    act(() => {
      fireEvent.contextMenu(row(container, '/work/charlie.ts')!);
    });
    const trash = await findByText(/Move to Recycle Bin|移到回收站/);
    expect(trash.closest('[role="menuitem"]')!.textContent).not.toMatch(/2/);
  });

  it('mac:⌘⌫ 移到废纸篓;单独 Backspace 不删', async () => {
    setPlatform('MacIntel');
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'Backspace', code: 'Backspace' });
    keyUp(row(container, '/work/beta.ts')!, { key: 'Backspace', code: 'Backspace' });
    expect(coApi.fs.trash).not.toHaveBeenCalled();
    key(row(container, '/work/beta.ts')!, { key: 'Meta', code: 'MetaLeft', metaKey: true });
    key(row(container, '/work/beta.ts')!, { key: 'Backspace', code: 'Backspace', metaKey: true });
    await confirmTrash();
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledWith('/work/beta.ts'));
  });

  it('Ctrl+C 复制焦点项到应用内剪贴板,在目录上 Ctrl+V 粘贴进该目录', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'c', code: 'KeyC', ctrlKey: true });
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: 'copy', paths: ['/work/beta.ts'] });
    keyUp(row(container, '/work/beta.ts')!, { key: 'c', code: 'KeyC' });
    keyUp(row(container, '/work/beta.ts')!, { key: 'Control', code: 'ControlLeft' });
    key(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    keyUp(row(container, '/work/alpha')!, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0'));
    key(row(container, '/work/alpha')!, { key: 'v', code: 'KeyV', ctrlKey: true });
    await waitFor(() =>
      expect(coApi.fs.copy).toHaveBeenCalledWith('/work/beta.ts', '/work/alpha/beta.ts'),
    );
  });

  it('Ctrl+X 剪切;焦点在文件上 Ctrl+V 粘贴到该文件的父目录', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'x', code: 'KeyX', ctrlKey: true });
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: 'cut', paths: ['/work/beta.ts'] });
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/alpha/inner.ts'] });
    keyUp(row(container, '/work/beta.ts')!, { key: 'x', code: 'KeyX' });
    key(row(container, '/work/beta.ts')!, { key: 'v', code: 'KeyV', ctrlKey: true });
    await waitFor(() =>
      expect(coApi.fs.copy).toHaveBeenCalledWith('/work/alpha/inner.ts', '/work/inner.ts'),
    );
  });

  it('mac:⌘C 之后(mac 不派发 C 的 keyup)方向键仍可导航', async () => {
    setPlatform('MacIntel');
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'Meta', code: 'MetaLeft', metaKey: true });
    key(row(container, '/work/beta.ts')!, { key: 'c', code: 'KeyC', metaKey: true });
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: 'copy', paths: ['/work/beta.ts'] });
    keyUp(row(container, '/work/beta.ts')!, { key: 'Meta', code: 'MetaLeft' });
    key(row(container, '/work/beta.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('0'));
  });
});

describe('FolderTree · 删除确认(VSCode explorer.confirmDelete)', () => {
  it('Delete 先弹确认:单文件标题含文件名、说明可从废纸篓恢复,初始焦点在「移到废纸篓」(可恢复,回车即执行);取消 → 不删、选中不动', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/bravo.ts');
    key(row(container, '/work/bravo.ts')!, { key: 'Delete', code: 'Delete' });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toMatch(/bravo\.ts/);
    expect(dialog.textContent).toMatch(/回收站|Recycle Bin/);
    const trashButton = within(dialog).getByRole('button', { name: TRASH_LABEL });
    await waitFor(() => expect(document.activeElement).toBe(trashButton));
    const cancel = within(dialog).getByRole('button', { name: CANCEL_LABEL });
    act(() => {
      fireEvent.click(cancel);
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(coApi.fs.trash).not.toHaveBeenCalled();
    expect(row(container, '/work/bravo.ts')!.getAttribute('aria-selected')).toBe('true');
  });

  it('多选删除:确认框列出 N 项', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true'));
    key(row(container, '/work/charlie.ts')!, { key: 'Delete', code: 'Delete' });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toMatch(/2/);
    expect(dialog.textContent).toMatch(/beta\.ts/);
    expect(dialog.textContent).toMatch(/charlie\.ts/);
  });

  // 第七十五轮审计 A2:⌘A 全选会连展开文件夹里的子项一起选中;删的只是最外层项(子项随父目录),确认框也只数 / 列最外层
  //(VSCode deleteFiles 先 distinctParents)
  async function selectWithExpandedFolder(container: HTMLElement, extra: readonly string[]): Promise<void> {
    act(() => {
      fireEvent.click(row(container, '/work/alpha')!);
    });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).not.toBeNull());
    for (const p of ['/work/alpha/inner.ts', ...extra]) {
      act(() => {
        fireEvent.click(row(container, p)!, { ctrlKey: true });
      });
      await waitFor(() => expect(row(container, p)!.getAttribute('aria-selected')).toBe('true'));
    }
    expect(row(container, '/work/alpha')!.getAttribute('aria-selected')).toBe('true');
  }

  it('选中展开的文件夹及其子项:确认框只算文件夹本身,按单个文件夹的句式(不列子项)', async () => {
    const { container } = await mount();
    await selectWithExpandedFolder(container, []);
    key(row(container, '/work/alpha/inner.ts')!, { key: 'Delete', code: 'Delete' });
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByRole('heading').textContent).toMatch(/alpha/);
    expect(within(dialog).getByRole('heading').textContent).not.toMatch(/2/);
    expect(dialog.textContent).not.toMatch(/inner\.ts/);
    expect(dialog.querySelector('ul')).toBeNull();
    await confirmTrash();
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledTimes(1));
    expect(coApi.fs.trash).toHaveBeenCalledWith('/work/alpha');
  });

  it('展开的文件夹 + 子项 + 另一文件:确认框数 2 项、只列最外层两项', async () => {
    const { container } = await mount();
    await selectWithExpandedFolder(container, ['/work/beta.ts']);
    key(row(container, '/work/beta.ts')!, { key: 'Delete', code: 'Delete' });
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByRole('heading').textContent).toMatch(/2/);
    const names = Array.from(dialog.querySelectorAll('li'), (li) => li.textContent);
    expect(names).toEqual(['alpha', 'beta.ts']);
  });

  it('按住 Delete 的自动重复(repeat)不弹确认、不删', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/bravo.ts');
    key(row(container, '/work/bravo.ts')!, { key: 'Delete', code: 'Delete', repeat: true });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(coApi.fs.trash).not.toHaveBeenCalled();
  });

  it('右键「移到废纸篓」走同一确认框;确认后才删', async () => {
    const { container, findByText } = await mount();
    act(() => {
      fireEvent.contextMenu(row(container, '/work/beta.ts')!);
    });
    const item = await findByText(TRASH_LABEL);
    act(() => {
      fireEvent.click(item.closest('[role="menuitem"]')!);
    });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toMatch(/beta\.ts/);
    expect(coApi.fs.trash).not.toHaveBeenCalled();
    await confirmTrash();
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledWith('/work/beta.ts'));
  });

  it('右键「移到废纸篓」→ 确认框打开期间焦点在框内;Esc 取消 → 焦点回到右键的那一行', async () => {
    const { container, findByText } = await mount();
    act(() => {
      fireEvent.contextMenu(row(container, '/work/bravo.ts')!);
    });
    const item = await findByText(TRASH_LABEL);
    act(() => {
      fireEvent.click(item.closest('[role="menuitem"]')!);
    });
    const dialog = await screen.findByRole('alertdialog');
    const trashButton = within(dialog).getByRole('button', { name: TRASH_LABEL });
    await waitFor(() => expect(document.activeElement).toBe(trashButton));
    // Radix 菜单关闭后的焦点还原(setTimeout)不得把焦点抢回遮罩后的树行
    await new Promise((r) => setTimeout(r, 30));
    expect(dialog.contains(document.activeElement)).toBe(true);
    act(() => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape', code: 'Escape' });
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row(container, '/work/bravo.ts')));
    expect(coApi.fs.trash).not.toHaveBeenCalled();
  });

  it('右键「移到废纸篓」确认后 → 焦点落到下一项(不掉到 body)', async () => {
    const { container, findByText } = await mount();
    act(() => {
      fireEvent.contextMenu(row(container, '/work/bravo.ts')!);
    });
    const item = await findByText(TRASH_LABEL);
    act(() => {
      fireEvent.click(item.closest('[role="menuitem"]')!);
    });
    await confirmTrash();
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledWith('/work/bravo.ts'));
    await waitFor(() => expect(document.activeElement).toBe(row(container, '/work/charlie.ts')));
  });

  it('explorer.confirmDelete 关闭 → 不弹确认直接移到废纸篓', async () => {
    h.settings = { 'explorer.confirmDelete': false };
    const { container } = await mount();
    await focusRow(container, '/work/bravo.ts');
    key(row(container, '/work/bravo.ts')!, { key: 'Delete', code: 'Delete' });
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledWith('/work/bravo.ts'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('FolderTree · 未显示隐藏文件时键盘不触及隐藏项', () => {
  const withHidden: FileEntry[] = [
    { path: '/work/.github', name: '.github', isDirectory: true },
    { path: '/work/.env', name: '.env', isDirectory: false },
    ...entries,
  ];
  beforeEach(() => {
    fsTree.set('/work', withHidden);
    // 默认显示隐藏文件(VSCode 同款);本组验证关掉之后的行为
    h.settings = { 'explorer.showHiddenFiles': false };
  });
  afterEach(() => {
    fsTree.set('/work', entries);
  });

  it('首个可见项上按 ArrowUp / Home 再 Delete → 删的是可见项,不是 .env / .github', async () => {
    const { container } = await mount();
    expect(row(container, '/work/.env')).toBeNull();
    await focusRow(container, '/work/alpha');
    key(row(container, '/work/alpha')!, { key: 'ArrowUp', code: 'ArrowUp' });
    keyUp(row(container, '/work/alpha')!, { key: 'ArrowUp', code: 'ArrowUp' });
    key(row(container, '/work/alpha')!, { key: 'Home', code: 'Home' });
    keyUp(row(container, '/work/alpha')!, { key: 'Home', code: 'Home' });
    key(row(container, '/work/alpha')!, { key: 'Delete', code: 'Delete' });
    await confirmTrash();
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalled());
    expect(vi.mocked(coApi.fs.trash).mock.calls.map((c) => c[0])).toEqual(['/work/alpha']);
  });

  it('关掉「显示隐藏文件」→ 选中集合里的隐藏项被移出:Delete / 复制只作用于仍可见的选中项', async () => {
    h.settings = { 'explorer.showHiddenFiles': true };
    const r = await mount();
    await waitFor(() => expect(row(r.container, '/work/.env')).not.toBeNull());
    await focusRow(r.container, '/work/.env');
    act(() => {
      fireEvent.click(row(r.container, '/work/beta.ts')!, { ctrlKey: true });
    });
    act(() => {
      fireEvent.click(row(r.container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(row(r.container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true'));
    h.settings = { 'explorer.showHiddenFiles': false };
    r.rerender(<FolderTree root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/.env')).toBeNull());
    // 右键菜单按选中集合作用(不经键盘的防御过滤)→ 验证的是选中集合本身已修剪
    act(() => {
      fireEvent.contextMenu(row(r.container, '/work/charlie.ts')!);
    });
    const copyItem = await r.findByText(/^(复制|Copy)$/);
    act(() => {
      fireEvent.click(copyItem.closest('[role="menuitem"]')!);
    });
    expect([...useExplorerClipboardStore.getState().paths].sort()).toEqual([
      '/work/beta.ts',
      '/work/charlie.ts',
    ]);
    key(row(r.container, '/work/charlie.ts')!, { key: 'Delete', code: 'Delete' });
    await confirmTrash();
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledTimes(2));
    expect(vi.mocked(coApi.fs.trash).mock.calls.map((c) => c[0]).sort()).toEqual([
      '/work/beta.ts',
      '/work/charlie.ts',
    ]);
  });

  it('切换「显示隐藏文件」→ 已加载目录刷新,隐藏项出现;再关 → 消失', async () => {
    const r = await mount();
    expect(row(r.container, '/work/.env')).toBeNull();
    h.settings = { 'explorer.showHiddenFiles': true };
    r.rerender(<FolderTree root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/.env')).not.toBeNull());
    h.settings = { 'explorer.showHiddenFiles': false };
    r.rerender(<FolderTree root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/.env')).toBeNull());
  });
});

describe('FolderTree · 键入跳转(type-to-navigate)', () => {
  it('键入 b → 跳到下一项 b 开头;连续键入 br → bravo.ts;只移焦点、选中不变(VSCode TypeNavigationController 只 setFocus)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/alpha');
    key(row(container, '/work/alpha')!, { key: 'b', code: 'KeyB' });
    await waitFor(() => expect(row(container, '/work/beta.ts')!.getAttribute('tabindex')).toBe('0'));
    key(row(container, '/work/beta.ts')!, { key: 'r', code: 'KeyR' });
    await waitFor(() => expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('0'));
    expect(selectedPaths(container)).toEqual(['/work/alpha']);
  });
});

describe('FolderTree · 输入框内按键不触发树热键', () => {
  it('重命名输入框里按 Delete / 字母 / Ctrl+C 不删除、不跳转、不写剪贴板', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'F2', code: 'F2' });
    keyUp(row(container, '/work/beta.ts')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = container.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    key(input, { key: 'Delete', code: 'Delete' });
    key(input, { key: 'c', code: 'KeyC' });
    key(input, { key: 'c', code: 'KeyC', ctrlKey: true });
    expect(coApi.fs.trash).not.toHaveBeenCalled();
    expect(useExplorerClipboardStore.getState().kind).toBeNull();
    expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('false');
  });
});

describe('FolderTree · 选中随方向键高频变化后右键菜单仍按最新选中', () => {
  it('Ctrl+单击多选两项后右键其中一项 → 「移到废纸篓」作用于整组(显示 2 项)', async () => {
    const { container, findByText } = await mount();
    await focusRow(container, '/work/beta.ts');
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true'));
    act(() => {
      fireEvent.contextMenu(row(container, '/work/beta.ts')!);
    });
    const trash = await findByText(/Move to Recycle Bin|移到回收站/);
    expect(trash.closest('[role="menuitem"]')!.textContent).toMatch(/2/);
  });
});

describe('FolderTree · Shift+F10 / 菜单键打开焦点行的右键菜单(VSCode 列表同)', () => {
  it('焦点行上 Shift+F10 → 打开该行的右键菜单;Esc 关闭 → 焦点回到该行', async () => {
    const { container, findByText } = await mount();
    await focusRow(container, '/work/bravo.ts');
    // jsdom 的 click 不移 DOM 焦点;真实点击行时焦点在行上(Esc 关菜单后 Radix 还给打开前的焦点元素)
    row(container, '/work/bravo.ts')!.focus();
    key(row(container, '/work/bravo.ts')!, { key: 'F10', code: 'F10', shiftKey: true });
    const trash = await findByText(TRASH_LABEL);
    const menu = trash.closest('[role="menu"]') as HTMLElement;
    expect(menu).not.toBeNull();
    // 文件行菜单:无「新建文件」(那是目录 / 空白处菜单)
    expect(menu.textContent).not.toMatch(/New File|新建文件/);
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    act(() => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape', code: 'Escape' });
    });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row(container, '/work/bravo.ts')));
  });

  it('菜单键(ContextMenu)同样打开;多选时作用于整组(显示 2 项)', async () => {
    const { container, findByText } = await mount();
    await focusRow(container, '/work/beta.ts');
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true'));
    key(row(container, '/work/charlie.ts')!, { key: 'ContextMenu', code: 'ContextMenu' });
    const trash = await findByText(TRASH_LABEL);
    expect(trash.closest('[role="menuitem"]')!.textContent).toMatch(/2/);
  });

  it('目录行上 Shift+F10 → 目录菜单(含「新建文件」)', async () => {
    const { container, findByText } = await mount();
    await focusRow(container, '/work/alpha');
    key(row(container, '/work/alpha')!, { key: 'F10', code: 'F10', shiftKey: true });
    expect(await findByText(/^(New File…|新建文件…|New File|新建文件)$/)).toBeTruthy();
  });
});

describe('FolderTree · 外部删除 / 改名后选中集剔除消失的项(VSCode Trait.onDidModelSplice)', () => {
  /** 改 /work 的磁盘列表并派发目录变化事件(watcher 刷新路径),等行出现 / 消失。 */
  async function externalChange(container: HTMLElement, next: FileEntry[], gonePath: string, present: boolean) {
    fsTree.set('/work', next);
    for (const [listener] of vi.mocked(coApi.fs.onDirChanged).mock.calls) {
      (listener as unknown as (p: string, f: unknown, c: boolean) => void)('/work', [], false);
    }
    await waitFor(() => expect(row(container, gonePath) !== null).toBe(present));
  }

  it('选中的文件被外部删除 → 移出选中集;同名重建后不再自动显示为选中', async () => {
    vi.mocked(coApi.fs.onDirChanged).mockClear();
    try {
      const { container } = await mount();
      await focusRow(container, '/work/charlie.ts');
      act(() => {
        fireEvent.click(row(container, '/work/beta.ts')!, { ctrlKey: true });
      });
      await waitFor(() => expect(row(container, '/work/beta.ts')!.getAttribute('aria-selected')).toBe('true'));
      await externalChange(container, entries.filter((e) => e.name !== 'charlie.ts'), '/work/charlie.ts', false);
      await externalChange(container, entries, '/work/charlie.ts', true);
      expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('false');
      expect(row(container, '/work/beta.ts')!.getAttribute('aria-selected')).toBe('true');
      // 键盘动作只作用于仍在的选中项
      key(row(container, '/work/beta.ts')!, { key: 'c', code: 'KeyC', ctrlKey: true });
      expect(useExplorerClipboardStore.getState().paths).toEqual(['/work/beta.ts']);
    } finally {
      fsTree.set('/work', entries);
    }
  });

  it('焦点项被外部删除 → 焦点修正到仍显示的行,同名重建后焦点 / 选中都不回到它', async () => {
    vi.mocked(coApi.fs.onDirChanged).mockClear();
    try {
      const { container } = await mount();
      await focusRow(container, '/work/bravo.ts');
      await externalChange(container, entries.filter((e) => e.name !== 'bravo.ts'), '/work/bravo.ts', false);
      await waitFor(() => expect(container.querySelector('[role=treeitem][tabindex="0"]')).not.toBeNull());
      expect(container.querySelectorAll('[role=treeitem][aria-selected="true"]')).toHaveLength(0);
      await externalChange(container, entries, '/work/bravo.ts', true);
      expect(row(container, '/work/bravo.ts')!.getAttribute('aria-selected')).toBe('false');
      expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('-1');
    } finally {
      fsTree.set('/work', entries);
    }
  });

  it('选中为空时扩选锚点被外部删除 → Shift+单击按焦点项(或被点行)作锚点范围选,不选空(VSCode changeSelection)', async () => {
    vi.mocked(coApi.fs.onDirChanged).mockClear();
    try {
      const { container } = await mount();
      await focusRow(container, '/work/charlie.ts');
      // ⌘ / Ctrl 单击取消选中:选中为空,锚点仍是 charlie.ts
      act(() => {
        fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
      });
      await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('false'));
      await externalChange(container, entries.filter((e) => e.name !== 'charlie.ts'), '/work/charlie.ts', false);
      await waitFor(() => expect(container.querySelector('[role=treeitem][tabindex="0"]')).not.toBeNull());
      const focused = container.querySelector('[role=treeitem][tabindex="0"]')!.getAttribute('title')!;
      act(() => {
        fireEvent.click(row(container, '/work/beta.ts')!, { shiftKey: true });
      });
      await waitFor(() => expect(row(container, '/work/beta.ts')!.getAttribute('aria-selected')).toBe('true'));
      expect(row(container, focused)!.getAttribute('aria-selected')).toBe('true');
    } finally {
      fsTree.set('/work', entries);
    }
  });
});

describe('FolderTree · Shift+单击的锚点不在显示中的行(VSCode 折叠时把锚点移出列表)', () => {
  it('锚点项因「全部折叠」不再显示 → Shift+单击以焦点项(折叠后修正到父目录 alpha)作锚点范围选,不选空', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.click(row(container, '/work/alpha')!);
    });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).not.toBeNull());
    await focusRow(container, '/work/alpha/inner.ts');
    act(() => {
      h.header!.onCollapseAll();
    });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).toBeNull());
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0'));
    act(() => {
      fireEvent.click(row(container, '/work/beta.ts')!, { shiftKey: true });
    });
    await waitFor(() => expect(row(container, '/work/beta.ts')!.getAttribute('aria-selected')).toBe('true'));
    const selected = Array.from(container.querySelectorAll('[role=treeitem][aria-selected="true"]')).map((el) =>
      el.getAttribute('title'),
    );
    expect(selected).toEqual(['/work/alpha', '/work/beta.ts']);
  });
});

// 第 301 轮 B 组:VSCode paneview.css `.pane:hover` / `.pane:focus-within > .pane-header .actions`:悬停整个视图(含树)或焦点在
// 视图内任意处时显示标题栏操作,不只是悬停 / 聚焦标题栏本身。jsdom 不算 :hover,按 Tailwind group 结构断言作用域:
// group 在 FolderTree 根(标题栏与树的共同祖先);操作条的 group-hover / group-focus-within 见 explorer-header.spec。
describe('FolderTree · 标题栏操作的显示作用域', () => {
  it('group 在整个资源管理器视图的根(含树行)', async () => {
    const { container } = await mount();
    const pane = row(container, '/work/beta.ts')!.closest('.group');
    expect(pane).toBe(container.querySelector('aside')!.firstElementChild);
  });
});
