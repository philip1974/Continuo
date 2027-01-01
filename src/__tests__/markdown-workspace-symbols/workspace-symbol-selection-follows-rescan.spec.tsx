// @vitest-environment jsdom
// BDD: markdown-workspace-symbols / ⌘P `#`(转到工作区中的符号):选择器开着时文件列表重扫(search.useIgnoreFiles 变化),新的符号插进排序后的列表 →
// 已用 ↓ 选中的符号应保持(同文件模式的 useFollowSelectedItem、VSCode pickerQuickAccess 保留活动项);Enter 打开的是用户选的那个(边界审计第 219 轮)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  pending: [] as { ignore: boolean; resolve: (v: unknown) => void }[],
  open: vi.fn(async (..._args: unknown[]) => ({ ok: true as const })),
}));
const DOCS: Record<string, string> = {
  '/w/a.md': '# Alpha\n\n## Beta\n',
  '/w/c.md': '# Gamma\n\n## Delta\n',
  '/w/ign/b.md': '# Aardvark\n\n## Bison\n',
  '/w/ign/d.md': '# Carrot\n',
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

beforeEach(() => {
  h.pending = [];
  localStorage.clear();
  useWorkspaceStore.setState({ root: '/w', recentRoots: [] });
  useSettingsValuesStore.setState({ values: {} });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], resultsRoot: null, loading: false, scanFailed: false });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('转到工作区中的符号:列表重扫后选中项跟着原来那个符号', () => {
  it('↓ 选中 `# Gamma`,忽略文件设置变化重扫插入新符号 → 仍选中 `# Gamma`,Enter 打开 c.md 第 1 行', async () => {
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => expect(h.pending).toHaveLength(1));
    await resolveScan();
    fireEvent.change(input(), { target: { value: '#' } });
    await waitFor(() => expect(optionTexts()).toHaveLength(4));
    for (let i = 0; i < 4 && !selectedText().startsWith('# Gamma'); i++) fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(selectedText().startsWith('# Gamma')).toBe(true);
    expect(useQuickOpenStore.getState().selectedIndex).toBeGreaterThan(0);

    act(() => useSettingsValuesStore.setState({ values: { [SEARCH_USE_IGNORE_FILES.id]: false } }));
    await waitFor(() => expect(h.pending).toHaveLength(1));
    await resolveScan();
    await waitFor(() => expect(optionTexts()).toHaveLength(7));

    expect(selectedText().startsWith('# Gamma')).toBe(true);
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect(h.open).toHaveBeenCalled());
    expect(h.open.mock.calls[0]![0]).toBe('/w/c.md');
    expect(h.open.mock.calls[0]![1]).toEqual({ line: 1 });
  });
});
