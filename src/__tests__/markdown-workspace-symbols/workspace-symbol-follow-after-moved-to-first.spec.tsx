// @vitest-environment jsdom
// BDD: markdown-workspace-symbols / ⌘P `#`:用户 ↓ 选中的符号在一次重扫后被跟随挪到了第一项,再一次重扫在它前面插入新符号 →
// 仍应选中用户选的那个(useFollowSelectedItem 把「跟随到第 0 项」当成「没移动过」不再跟,高亮落到新插入的符号,Enter 打开别的文件)(边界审计第 220 轮)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  pending: [] as { ignore: boolean; resolve: (v: unknown) => void }[],
  open: vi.fn(async (..._args: unknown[]) => ({ ok: true as const })),
}));
const DOCS: Record<string, string> = {
  '/w/ign/b.md': '# Aardvark\n\n## Bison\n',
  '/w/a.md': '# Alpha\n\n## Beta\n',
  '/w/c.md': '# Gamma\n\n## Delta\n',
};
vi.mock('@/plugins/quick-open/walk-files', () => ({
  walkWorkspaceFiles: vi.fn(
    (o: { useIgnoreFiles: boolean }) =>
      new Promise((resolve) => {
        h.pending.push({ ignore: o.useIgnoreFiles, resolve });
      }),
  ),
}));
vi.mock('@/panels/Editor/markdown-workspace-index', async (orig) => {
  const real = await orig<typeof import('@/panels/Editor/markdown-workspace-index')>();
  const index = {
    factsOf: vi.fn(async (_root: string, paths: readonly string[]) =>
      new Map(paths.map((p) => [p, real.markdownDocumentFacts(DOCS[p]!)])),
    ),
  };
  return { ...real, markdownWorkspaceIndex: () => index };
});
vi.mock('@/plugins/co-app', async (orig) => ({
  ...(await orig<typeof import('@/plugins/co-app')>()),
  openFileInEditor: h.open,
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
  return Object.keys(DOCS)
    .filter((p) => !useIgnoreFiles || !p.includes('/ign/'))
    .map((absPath) => {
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
  useSettingsValuesStore.setState({ values: { [SEARCH_USE_IGNORE_FILES.id]: false } });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], resultsRoot: null, loading: false, scanFailed: false });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('转到工作区中的符号:选中项被跟随到第一项后,再次重扫仍跟着它', () => {
  it('↓ 选中 `# Alpha` → 重扫去掉 ign/ 后它排第一 → 重扫加回 ign/ → 仍选中 `# Alpha`,Enter 打开 a.md', async () => {
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => expect(h.pending).toHaveLength(1));
    await resolveScan();
    fireEvent.change(input(), { target: { value: '#' } });
    await waitFor(() => expect(optionTexts()).toHaveLength(6));
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(selectedText()).toBe('# Alphaa.md');

    await setUseIgnoreFiles(true);
    await waitFor(() => expect(optionTexts()).toHaveLength(4));
    expect(selectedText()).toBe('# Alphaa.md');

    await setUseIgnoreFiles(false);
    await waitFor(() => expect(optionTexts()).toHaveLength(6));
    expect(selectedText()).toBe('# Alphaa.md');
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect(h.open).toHaveBeenCalled());
    expect(h.open.mock.calls[0]![0]).toBe('/w/a.md');
  });
});
