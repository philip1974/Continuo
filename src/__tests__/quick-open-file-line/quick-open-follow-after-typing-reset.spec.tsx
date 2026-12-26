// @vitest-environment jsdom
// BDD: quick-open-file-line / ⌘P 文件模式:↓ 选过文件后又输入了文字(补 `:行号`),选中项回到第一项(= 没移动过);此后重扫在最前面多出一个更匹配的文件 →
// 它应成为默认选中(与没按过 ↓ 时一致)。useFollowSelectedItem 的 chosen 只看「去掉行号 / 首尾空白后的查询」没变,把输入前的移动记成
// 「选过」,之后一直跟着第一项那个文件,Enter 打开的不是排在最前的文件(边界审计第 221 轮)。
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

describe('⌘P:输入文字使选中项回到第一项后,新排到最前的文件成为默认选中', () => {
  for (const moved of [false, true]) {
    it(`输入 ab${moved ? ' → ↓↓' : ''} → 改成 ab:5 → 重扫多出 ign/ab.md 排第一 → 选中 ab.md,Enter 打开它`, async () => {
      useQuickOpenStore.setState({ isOpen: true });
      render(<QuickOpenModal />);
      await waitFor(() => expect(h.pending).toHaveLength(1));
      await resolveScan();
      fireEvent.change(input(), { target: { value: 'ab' } });
      await waitFor(() => expect(optionTexts()).toHaveLength(3));
      if (moved) {
        fireEvent.keyDown(input(), { key: 'ArrowDown' });
        fireEvent.keyDown(input(), { key: 'ArrowDown' });
        expect(selectedText()).toBe('zab.md');
      }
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
  }
});
