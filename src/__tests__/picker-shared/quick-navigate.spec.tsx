// @vitest-environment jsdom
// BDD: picker-shared 规则 10 / 15 / 16 —— 选择器容器获焦把焦点交回搜索框;Quick Open / 打开最近的快速导航(VSCode quickNavigate);
// 选择器开着时再按其热键不关闭。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const h = vi.hoisted(() => ({
  openFileByPath: vi.fn(async (_p: string, _d: unknown, _o?: unknown) => ({ ok: true as const, data: undefined })),
  openRecentRootOrNotify: vi.fn(async (_p: string, _s: unknown, _m: unknown) => {}),
}));
vi.mock('@/panels/Editor/editor-file-actions', async (orig) => ({
  ...(await orig<typeof import('@/panels/Editor/editor-file-actions')>()),
  openFileByPath: h.openFileByPath,
}));
vi.mock('@/panels/Explorer/open-recent-root', async (orig) => ({
  ...(await orig<typeof import('@/panels/Explorer/open-recent-root')>()),
  openRecentRootOrNotify: h.openRecentRootOrNotify,
}));
vi.mock('@/panels/Editor/editor-engine-loaders', async (orig) => ({
  ...(await orig<object>()),
  preloadCodeEditorEngine: () => Promise.resolve(),
}));
vi.mock('../../plugins/quick-open/walk-files', () => ({ walkWorkspaceFiles: vi.fn() }));
// jsdom 无布局:virtualizer 渲染全部行
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));

import { Modal } from '@/design';
import { focusPickerInput } from '@/plugins/picker/picker-dialog-focus';
import { QuickOpenModal } from '@/plugins/quick-open/QuickOpenModal';
import { useQuickOpenStore, type QuickOpenFile } from '@/plugins/quick-open/store';
import { useQuickOpenHotkey } from '@/plugins/quick-open/useQuickOpenHotkey';
import { useCommandPaletteHotkey } from '@/plugins/command-palette/useCommandPaletteHotkey';
import { useCommandPaletteStore } from '@/plugins/command-palette/store';
import { walkWorkspaceFiles } from '@/plugins/quick-open/walk-files';
import { OpenRecentModal } from '@/plugins/open-recent/OpenRecentModal';
import { useOpenRecentStore } from '@/plugins/open-recent/store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { setLocale } from '@/i18n';

const walkMock = walkWorkspaceFiles as unknown as ReturnType<typeof vi.fn>;
const origPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');

function file(relPath: string): QuickOpenFile {
  return { name: relPath.split('/').pop()!, relPath, relPathLower: relPath.toLowerCase(), absPath: `/proj/${relPath}` };
}

function Workbench() {
  useQuickOpenHotkey();
  useCommandPaletteHotkey();
  return <QuickOpenModal />;
}

const comboboxOf = (): HTMLInputElement => document.querySelector<HTMLInputElement>('[role=combobox]')!;
const metaP = (target: Document | Element, shiftKey = false): boolean =>
  fireEvent.keyDown(target, { key: shiftKey ? 'P' : 'p', metaKey: true, shiftKey });

beforeEach(() => {
  setLocale('en');
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  walkMock.mockResolvedValue({ ok: true, data: ['a.ts', 'b.ts', 'c.ts'].map(file) });
  useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], resultsRoot: null, loading: false, scanFailed: false });
  useCommandPaletteStore.getState().close();
  useOpenRecentStore.getState().close();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  if (origPlatform) Object.defineProperty(navigator, 'platform', origPlatform);
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
});

async function openQuickOpen(): Promise<HTMLInputElement> {
  render(<Workbench />);
  act(() => {
    metaP(document);
  });
  await waitFor(() => expect(document.querySelectorAll('[role=option]').length).toBe(3));
  return comboboxOf();
}

describe('规则 15:对话框容器自身获焦 → 焦点交回搜索框(VSCode quickInputController 容器 focus → inputBox.setFocus)', () => {
  it('点列表留白 / 从行拖出松开(焦点落到 role=dialog 容器)→ 回到搜索框,↓ 与输入照常', async () => {
    const input = await openQuickOpen();
    const dialog = document.querySelector<HTMLElement>('[role=dialog]')!;
    act(() => dialog.focus());
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(useQuickOpenStore.getState().selectedIndex).toBe(1);
  });

  it('通用:焦点落到容器里的可获焦子元素(按钮)不改;Modal 不传 onFocus 时容器照旧可获焦', () => {
    render(
      <Modal visible onFocus={focusPickerInput} aria-label="picker">
        <input role="combobox" aria-label="q" />
        <button type="button">btn</button>
      </Modal>,
    );
    const dialog = document.querySelector<HTMLElement>('[role=dialog]')!;
    const button = document.querySelector('button')!;
    act(() => button.focus());
    expect(document.activeElement).toBe(button);
    act(() => dialog.focus());
    expect(document.activeElement).toBe(document.querySelector('[role=combobox]'));
    cleanup();
    render(
      <Modal visible aria-label="plain">
        <button type="button">ok</button>
      </Modal>,
    );
    const plain = document.querySelector<HTMLElement>('[role=dialog]')!;
    act(() => plain.focus());
    expect(document.activeElement).toBe(plain);
  });

  it('所有用 usePickerList 的选择器都给 Modal 挂 focusPickerInput', () => {
    const root = join(__dirname, '..', '..', 'plugins');
    for (const rel of [
      'command-palette/CommandPalette.tsx',
      'editor-encoding/EncodingPickerModal.tsx',
      'locale-picker/LocalePickerModal.tsx',
      'open-recent/OpenRecentModal.tsx',
      'switch-window/SwitchWindowModal.tsx',
      'theme-picker/ThemePickerModal.tsx',
      'definition-picker/DefinitionPickerModal.tsx',
      'quick-open/QuickOpenModal.tsx',
    ]) {
      expect(readFileSync(join(root, rel), 'utf-8'), rel).toMatch(/<Modal\b[^>]*\bonFocus=\{focusPickerInput\}/);
    }
  });
});

describe('规则 16:Quick Open 快速导航(VSCode quickOpenNavigateNext / PreviousInFilePicker)', () => {
  it('文件模式:⌘P 选中下一项、不关闭;松开 ⌘ 打开选中项(⌘P ⌘P 松手 = 上一个编辑器)', async () => {
    const input = await openQuickOpen();
    expect(metaP(input)).toBe(false);
    expect(useQuickOpenStore.getState()).toMatchObject({ isOpen: true, selectedIndex: 1 });
    expect(h.openFileByPath).not.toHaveBeenCalled();
    fireEvent.keyUp(input, { key: 'Meta' });
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledTimes(1));
    expect(h.openFileByPath.mock.calls[0]![0]).toBe('/proj/b.ts');
    expect(useQuickOpenStore.getState().isOpen).toBe(false);
  });

  it('⇧⌘P 选中上一项(不切到命令面板);松开 ⇧ 而 ⌘ 仍按着不打开,松开 ⌘ 才打开', async () => {
    const input = await openQuickOpen();
    metaP(input, true);
    expect(useQuickOpenStore.getState()).toMatchObject({ isOpen: true, selectedIndex: 2 });
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    fireEvent.keyUp(input, { key: 'Shift', metaKey: true });
    expect(h.openFileByPath).not.toHaveBeenCalled();
    fireEvent.keyUp(input, { key: 'Meta' });
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledTimes(1));
    expect(h.openFileByPath.mock.calls[0]![0]).toBe('/proj/c.ts');
  });

  it('只按了打开 Quick Open 的那次 ⌘P:松开 ⌘ 不打开任何项;↓ 移动后松开 ⌘ 也不打开', async () => {
    const input = await openQuickOpen();
    fireEvent.keyUp(input, { key: 'Meta' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyUp(input, { key: 'Meta' });
    expect(h.openFileByPath).not.toHaveBeenCalled();
    expect(useQuickOpenStore.getState().isOpen).toBe(true);
  });

  it('⌘P 后窗口失焦(⌘Tab 切走、在别处松开 ⌘):回来后松开 ⌘ 不打开,面板仍开着、选中项不变', async () => {
    const input = await openQuickOpen();
    metaP(input);
    act(() => {
      window.dispatchEvent(new FocusEvent('blur'));
    });
    fireEvent.keyUp(input, { key: 'Meta' });
    expect(h.openFileByPath).not.toHaveBeenCalled();
    expect(useQuickOpenStore.getState()).toMatchObject({ isOpen: true, selectedIndex: 1 });
    // 再次 ⌘P 重新进入快速导航,松开 ⌘ 照常打开
    metaP(input);
    fireEvent.keyUp(input, { key: 'Meta' });
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledTimes(1));
    expect(h.openFileByPath.mock.calls[0]![0]).toBe('/proj/c.ts');
  });

  it('`:` / `@` / `#` 模式下 ⌘P 切回文件搜索(保留前缀后的文字,VSCode QuickAccessController.show 换前缀),不关闭', async () => {
    const input = await openQuickOpen();
    for (const q of [':12', '@foo', '#bar']) {
      act(() => useQuickOpenStore.getState().setQuery(q));
      metaP(input);
      expect(useQuickOpenStore.getState()).toMatchObject({ isOpen: true, query: q.slice(1) });
    }
    fireEvent.keyUp(input, { key: 'Meta' });
    expect(h.openFileByPath).not.toHaveBeenCalled();
  });
});

describe('规则 10:选择器开着时再按其热键不关闭(VSCode 同前缀 show 直接返回)', () => {
  it('命令面板开着按 ⇧⌘P → 仍开着', () => {
    render(<Workbench />);
    act(() => {
      metaP(document, true);
    });
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    act(() => {
      metaP(document, true);
    });
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });
});

describe('规则 16:打开最近 ⌃R 快速导航(mac,VSCode quickOpenNavigateNext / PreviousInRecentFilesPicker)', () => {
  it('打开最近:开着时最近列表变了 → 选中项跟着原来那个文件夹,Enter 不切到相邻的另一个工作区(边界审计第 119 轮)', () => {
    useWorkspaceStore.setState({ root: '/p/current', recentRoots: ['/p/current', '/p/alpha', '/q/beta', '/q/gamma'] });
    useOpenRecentStore.getState().open();
    render(<OpenRecentModal />);
    const input = comboboxOf();
    fireEvent.keyDown(input, { key: 'ArrowDown' }); // beta
    act(() => useWorkspaceStore.setState({ recentRoots: ['/z/new', '/p/current', '/p/alpha', '/q/beta', '/q/gamma'] }));
    expect(useOpenRecentStore.getState().selectedIndex).toBe(2);
    h.openRecentRootOrNotify.mockClear();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(h.openRecentRootOrNotify.mock.calls[0]![0]).toBe('/q/beta');
  });

  it('⌃R 选中下一项、⌃⇧R 上一项;松开 ⌃ 打开选中项', async () => {
    useWorkspaceStore.setState({ root: null, recentRoots: ['/r/one', '/r/two', '/r/three'] });
    useOpenRecentStore.getState().open();
    render(<OpenRecentModal />);
    const input = comboboxOf();
    expect(fireEvent.keyDown(input, { key: 'r', ctrlKey: true })).toBe(false);
    // 俄语布局 ⌃К(物理键 KeyR)同样是下一项(按物理键,与打开最近的 ⌃R 同口径)
    fireEvent.keyDown(input, { key: 'к', code: 'KeyR', ctrlKey: true });
    expect(useOpenRecentStore.getState().selectedIndex).toBe(2);
    fireEvent.keyDown(input, { key: 'R', ctrlKey: true, shiftKey: true });
    expect(useOpenRecentStore.getState().selectedIndex).toBe(1);
    fireEvent.keyUp(input, { key: 'Control' });
    expect(h.openRecentRootOrNotify).toHaveBeenCalledTimes(1);
    expect(h.openRecentRootOrNotify.mock.calls[0]![0]).toBe('/r/two');
  });
});
