// @vitest-environment jsdom
// BDD: quick-open-file-line / ⌘P 文件模式「跟随原选中项」两处与选中项来源不符(40bfd30aa 起 chosen 只看下标是否 > 0 / 是否被改过):
// 1. 用户 ↓ 再 ↑ 回到第一项(亲手选的)→ 被当成「没选过」,重扫在最前面多出文件后高亮跳到新文件,Enter 打开的不是用户选的
//    (VSCode pickerQuickAccess 保留当前活动项,microsoft/vscode#102480)
// 2. 选中项被跟随挪到第一项后再输入 `:行号`(选中项本就在第一项,下标没变)→ 仍记成「选过」,之后一直跟着它,
//    与「输入把选中项重置回第一项 → 新排到最前的成为默认」(同目录 follow-after-typing-reset)不一致(边界审计第 222 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  pending: [] as { ignore: boolean; resolve: (v: unknown) => void }[],
  open: vi.fn(async (..._args: unknown[]) => ({ ok: true as const })),
}));
const PATHS = ['/w/ign/ab.md', '/w/xab.md', '/w/yab.md', '/w/zab.md'];
vi.mock('@/plugins/quick-open/walk-files', () => ({
  walkWorkspaceFiles: vi.fn(
    (o: { useIgnoreFiles: boolean }) =>
      new Promise((resolve) => {
        h.pending.push({ ignore: o.useIgnoreFiles, resolve });
      }),
  ),
}));
vi.mock('@/plugins/co-app', async (orig) => ({
  ...(await orig<typeof import('@/plugins/co-app')>()),
  openFileInEditor: h.open,
}));
// 不带行号的 Enter 走 editor-file-actions 的 openFileByPath
vi.mock('@/panels/Editor/editor-file-actions', async (orig) => ({
  ...(await orig<object>()),
  openFileByPath: h.open,
}));
vi.mock('@/panels/Editor/editor-engine-loaders', async (orig) => ({
  ...(await orig<object>()),
  preloadCodeEditorEngine: () => Promise.resolve(),
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { QuickOpenModal } from '@/plugins/quick-open/QuickOpenModal';
import { useQuickOpenStore } from '@/plugins/quick-open/store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';
import { SEARCH_USE_IGNORE_FILES } from '@/plugins/settings/core-setting-specs';

function filesFor(useIgnoreFiles: boolean) {
  return PATHS.filter((p) => !useIgnoreFiles || !p.includes('/ign/')).map((absPath) => {
    const relPath = absPath.slice('/w/'.length);
    return { absPath, relPath, relPathLower: relPath.toLowerCase(), name: relPath.split('/').pop()! };
  });
}
async function resolveScan(): Promise<void> {
  const p = h.pending.shift()!;
  await act(async () => p.resolve({ ok: true, data: filesFor(p.ignore) }));
}
const input = (): HTMLInputElement => screen.getByRole('combobox') as HTMLInputElement;
const optionTexts = (): string[] => screen.queryAllByRole('option').map((o) => o.textContent ?? '');
const selectedText = (): string => document.querySelector('[role=option][aria-selected=true]')?.textContent ?? '';
async function setUseIgnoreFiles(value: boolean): Promise<void> {
  act(() => useSettingsValuesStore.setState({ values: { [SEARCH_USE_IGNORE_FILES.id]: value } }));
  await waitFor(() => expect(h.pending).toHaveLength(1));
  await resolveScan();
}

beforeEach(() => {
  h.pending = [];
  localStorage.clear();
  useWorkspaceStore.setState({ root: '/w', recentRoots: [] });
  useSettingsValuesStore.setState({ values: { [SEARCH_USE_IGNORE_FILES.id]: true } });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], resultsRoot: null, loading: false, scanFailed: false });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('⌘P 跟随原选中项:选中项来源', () => {
  it('输入 ab → ↓ → ↑ 回到 xab.md → 重扫多出 ign/ab.md 排第一 → 仍选中 xab.md,Enter 打开它', async () => {
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => expect(h.pending).toHaveLength(1));
    await resolveScan();
    fireEvent.change(input(), { target: { value: 'ab' } });
    await waitFor(() => expect(optionTexts()).toHaveLength(3));
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(selectedText()).toBe('yab.md');
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    expect(selectedText()).toBe('xab.md');

    await setUseIgnoreFiles(false);
    await waitFor(() => expect(optionTexts()).toHaveLength(4));
    expect(optionTexts()[0]).toBe('ab.mdign');
    expect(selectedText()).toBe('xab.md');
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect(h.open).toHaveBeenCalled());
    expect(h.open.mock.calls[0]![0]).toBe('/w/xab.md');
  });

  it('↓ 选 xab.md → 重扫后它被跟随到第一项 → 改成 ab:5 → 重扫多出 ign/ab.md 排第一 → 选中 ab.md,Enter 打开它', async () => {
    useSettingsValuesStore.setState({ values: { [SEARCH_USE_IGNORE_FILES.id]: false } });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => expect(h.pending).toHaveLength(1));
    await resolveScan();
    fireEvent.change(input(), { target: { value: 'ab' } });
    await waitFor(() => expect(optionTexts()).toHaveLength(4));
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(selectedText()).toBe('xab.md');
    await setUseIgnoreFiles(true);
    await waitFor(() => expect(optionTexts()).toHaveLength(3));
    expect(selectedText()).toBe('xab.md');

    fireEvent.change(input(), { target: { value: 'ab:5' } });
    expect(selectedText()).toBe('xab.md');
    await setUseIgnoreFiles(false);
    await waitFor(() => expect(optionTexts()).toHaveLength(4));
    expect(optionTexts()[0]).toBe('ab.mdign');
    expect(selectedText()).toBe('ab.mdign');
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect(h.open).toHaveBeenCalled());
    expect(h.open.mock.calls[0]![0]).toBe('/w/ign/ab.md');
  });
});
