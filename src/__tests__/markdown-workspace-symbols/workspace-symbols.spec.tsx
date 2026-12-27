// @vitest-environment jsdom
// BDD: markdown-workspace-symbols(测试环境界面语言为中文)—— ⌘P `#`:列表 / 排序 / 过滤 / 扫描中 / 打开到行 / 侧边打开 / 无结果 / 命令。
// 文件扫描与工作区索引换成替身。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  docs: {} as Record<string, string>,
  gate: null as Promise<void> | null,
  open: vi.fn(async () => ({ ok: true as const })),
  side: vi.fn(() => 'side-group'),
}));
vi.mock('../../plugins/quick-open/walk-files', () => ({
  walkWorkspaceFiles: vi.fn(async () => ({
    ok: true,
    data: Object.keys(h.docs).map((absPath) => {
      const relPath = absPath.slice('/w/'.length);
      return { absPath, relPath, relPathLower: relPath.toLowerCase(), name: relPath.split('/').pop()! };
    }),
  })),
}));
vi.mock('@/panels/Editor/markdown-workspace-index', async (orig) => {
  const real = await orig<typeof import('@/panels/Editor/markdown-workspace-index')>();
  const index = {
    factsOf: vi.fn(async (_root: string, paths: readonly string[]) => {
      if (h.gate) await h.gate;
      return new Map(paths.map((p) => [p, real.markdownDocumentFacts(h.docs[p]!)]));
    }),
  };
  return { ...real, markdownWorkspaceIndex: () => index };
});
vi.mock('@/plugins/co-app', async (orig) => ({
  ...(await orig<typeof import('@/plugins/co-app')>()),
  openFileInEditor: h.open,
}));
vi.mock('@/shell/dock/explorer-editor-drop', async (orig) => ({
  ...(await orig<typeof import('@/shell/dock/explorer-editor-drop')>()),
  takeSideEditorGroup: h.side,
}));
vi.mock('../../panels/Editor/editor-engine-loaders', async (orig) => ({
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
import { useQuickOpenStore, type QuickOpenFile } from '@/plugins/quick-open/store';
import { filterWorkspaceSymbols, workspaceSymbolsOf } from '@/plugins/quick-open/use-goto-workspace-symbol';
import { filterGotoSymbols } from '@/plugins/quick-open/use-goto-symbol';
import { parseMarkdownSymbols } from '@/panels/Editor/markdown-symbols';
import { editorCommandSpecs, openWorkspaceSymbols, SHOW_ALL_SYMBOLS_COMMAND_ID } from '@/panels/Editor/editor-commands';
import { useWorkspaceStore } from '@/stores/workspace.store';

const DOCS: Record<string, string> = {
  '/w/index.md': '# 索引\n\n## 待办\n',
  '/w/notes/note-041.md': '# Note 41\n\n## Topic 41\n',
  '/w/notes/note-042.md': '# Note 42\n\nbody\n\n## Topic 42\n',
  '/w/src/app.ts': '// # not a heading\n',
};

const input = (): HTMLInputElement => screen.getByRole('combobox') as HTMLInputElement;
const type = (q: string): void => {
  fireEvent.change(input(), { target: { value: q } });
};
const optionTexts = (): string[] => screen.queryAllByRole('option').map((o) => o.textContent ?? '');

beforeEach(() => {
  h.docs = { ...DOCS };
  h.gate = null;
  useWorkspaceStore.setState({ root: '/w', recentRoots: [] });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], resultsRoot: null, loading: false, scanFailed: false });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('2. 列表(纯函数)', () => {
  const f = (absPath: string): QuickOpenFile => ({ absPath, relPath: absPath, relPathLower: absPath, name: absPath });
  it('名称 `## 标题`,按名称排序;过滤按模糊分数', () => {
    const heads: Record<string, { text: string; level: number; line: number }[]> = {
      '/a.md': [{ text: 'Zeta', level: 1, line: 1 }, { text: 'Topic 42', level: 2, line: 5 }],
      '/b.md': [{ text: 'Alpha', level: 3, line: 2 }],
    };
    const all = workspaceSymbolsOf([f('/a.md'), f('/b.md')], (p) => heads[p]);
    expect(all.map((s) => s.name)).toEqual(['## Topic 42', '# Zeta', '### Alpha'].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
    expect(filterWorkspaceSymbols(all, 'topic 42').map((s) => [s.name, s.file.absPath, s.line])).toEqual([['## Topic 42', '/a.md', 5]]);
    expect(filterWorkspaceSymbols(all, '')).toBe(all);
  });
  // VSCode symbolsQuickAccess / gotoSymbolQuickAccess 用 scoreFuzzy2 按分数排:连续命中排在零散凑出的子序列前
  it('过滤:连续命中排在零散子序列命中前(# 与 @ 同)', () => {
    const heads = { '/a.md': [{ text: 'Troubleshooting', level: 2, line: 1 }, { text: 'Settings', level: 2, line: 3 }] };
    const all = workspaceSymbolsOf([f('/a.md')], (p) => heads[p as '/a.md']);
    expect(filterWorkspaceSymbols(all, 'tti').map((s) => s.name)).toEqual(['## Settings', '## Troubleshooting']);
    const syms = parseMarkdownSymbols('## Troubleshooting\n## Settings').flat;
    expect(filterGotoSymbols(syms, 'tti', () => undefined).items.map((s) => s.name)).toEqual(['## Settings', '## Troubleshooting']);
  });
  it('名称里的空白压成一个空格(同大纲 / @):跨行的 Setext 标题、含 Tab 的标题照常搜到', () => {
    const heads = { '/x.md': [{ text: 'Para\nline2', level: 2, line: 1 }, { text: 'a\tb', level: 1, line: 5 }] };
    const all = workspaceSymbolsOf([f('/x.md')], (p) => heads[p as '/x.md']);
    expect(all.map((s) => s.name)).toEqual(['# a b', '## Para line2']);
    expect(filterWorkspaceSymbols(all, 'para line2').map((s) => s.name)).toEqual(['## Para line2']);
    expect(filterWorkspaceSymbols(all, 'a b').map((s) => s.name)).toContain('# a b');
  });
  it('带空格:第一段匹配名称、其余各段匹配文件相对路径(VSCode symbol / container 拆分);整段能匹配名称时不看路径', () => {
    const g = (relPath: string): QuickOpenFile => ({ absPath: `/w/${relPath}`, relPath, relPathLower: relPath.toLowerCase(), name: relPath });
    const heads: Record<string, { text: string; level: number; line: number }[]> = {
      '/w/projects/alpha.md': [{ text: '重复', level: 2, line: 3 }, { text: 'Change Log', level: 2, line: 9 }],
      '/w/projects/beta.md': [{ text: '重复', level: 2, line: 4 }],
      '/w/notes/Change.md': [{ text: 'Log', level: 1, line: 1 }],
    };
    const all = workspaceSymbolsOf([g('projects/alpha.md'), g('projects/beta.md'), g('notes/Change.md')], (p) => heads[p]);
    const pick = (q: string) => filterWorkspaceSymbols(all, q).map((s) => `${s.name} @ ${s.file.relPath}`);
    expect(pick('重复')).toEqual(['## 重复 @ projects/alpha.md', '## 重复 @ projects/beta.md']);
    expect(pick('重复 alpha')).toEqual(['## 重复 @ projects/alpha.md']);
    expect(pick('重复 proj beta')).toEqual(['## 重复 @ projects/beta.md']); // 其余每一段都要匹配路径
    expect(pick('重复 nothing')).toEqual([]);
    // 整段匹配名称(「change log」就是那个标题)→ 不再按路径过滤;按第一段 + 路径匹配的也在
    expect(pick('change log')).toEqual(['## Change Log @ projects/alpha.md']);
    expect(pick('log change')).toEqual(['# Log @ notes/Change.md']);
  });
});

describe('⌘P `#`', () => {
  it('1. 命令「转到工作区中的符号…」预填 `#`;没有默认快捷键(⌘T 是新建终端)', async () => {
    const spec = editorCommandSpecs('mac').find((c) => c.id === SHOW_ALL_SYMBOLS_COMMAND_ID)!;
    expect(spec.hotkey).toBeUndefined();
    expect(spec.title).toBe('Go to Symbol in Workspace…');
    act(() => openWorkspaceSymbols());
    render(<QuickOpenModal />);
    expect(input().value).toBe('#');
    await waitFor(() => expect(optionTexts()).toHaveLength(6));
  });

  it('2–3. 扫描中显示「扫描中…」;列出所有 Markdown 的标题 + 相对路径(代码文件不提供),按名称排序', async () => {
    let release!: () => void;
    h.gate = new Promise((r) => (release = r));
    act(() => useQuickOpenStore.getState().openWith('#'));
    render(<QuickOpenModal />);
    expect(await screen.findAllByText('扫描中…')).toHaveLength(2); // 可见提示 + 常驻结果计数区
    await act(async () => release());
    await waitFor(() => expect(optionTexts()).toHaveLength(6));
    expect(optionTexts()).toEqual([
      '# Note 41notes/note-041.md',
      '# Note 42notes/note-042.md',
      '# 索引index.md',
      '## Topic 41notes/note-041.md',
      '## Topic 42notes/note-042.md',
      '## 待办index.md',
    ]);
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('工作区符号');
  });

  it('2 / 4. 过滤 `#Topic 42` → Enter 常驻打开该文件并跳到标题所在行', async () => {
    act(() => useQuickOpenStore.getState().openWith('#'));
    render(<QuickOpenModal />);
    await waitFor(() => expect(optionTexts()).toHaveLength(6));
    type('#Topic 42');
    await waitFor(() => expect(optionTexts()[0]).toBe('## Topic 42notes/note-042.md'));
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect(h.open).toHaveBeenCalled());
    expect(h.open).toHaveBeenCalledWith('/w/notes/note-042.md', { line: 5 }, { preview: false, onSuperseded: expect.any(Function) }, {
      clampToDocument: true,
      focusIntent: expect.anything(),
    });
    expect(useQuickOpenStore.getState().isOpen).toBe(false);
  });

  it('4. ⌥Enter 在侧边打开;单击同 Enter', async () => {
    act(() => useQuickOpenStore.getState().openWith('#待办'));
    render(<QuickOpenModal />);
    await waitFor(() => expect(optionTexts()[0]).toBe('## 待办index.md'));
    fireEvent.keyDown(input(), { key: 'Enter', altKey: true });
    await waitFor(() => expect(h.open).toHaveBeenCalled());
    expect(h.open).toHaveBeenLastCalledWith('/w/index.md', { line: 3 }, { preview: false, groupId: 'side-group', onSuperseded: expect.any(Function) }, {
      clampToDocument: true,
      focusIntent: expect.anything(),
    });
    cleanup();
    // 清掉上次扫描结果:否则重开时先按旧文件列表、扫描完成后再按新列表各动态 import 一次索引,两次并发 import。
    // vitest 4 对同一模块里并发的动态 import 共用 callstack 判自引用,后一次会拿到未 mock 的真实索引(上游已知限制)。
    useQuickOpenStore.setState({ results: [], resultsRoot: null });
    act(() => useQuickOpenStore.getState().openWith('#Note 41'));
    render(<QuickOpenModal />);
    await waitFor(() => expect(optionTexts()[0]).toBe('# Note 41notes/note-041.md'));
    fireEvent.click(screen.getAllByRole('option')[0]!);
    await waitFor(() =>
      expect(h.open).toHaveBeenLastCalledWith('/w/notes/note-041.md', { line: 1 }, { preview: false, onSuperseded: expect.any(Function) }, {
        clampToDocument: true,
        focusIntent: expect.anything(),
      }),
    );
  });

  it('5. 无匹配 / 没有 Markdown →「没有匹配的工作区符号」', async () => {
    act(() => useQuickOpenStore.getState().openWith('#zzzz'));
    render(<QuickOpenModal />);
    expect(await screen.findAllByText('没有匹配的工作区符号')).toHaveLength(2); // 可见提示 + 常驻结果计数区
    cleanup();
    h.docs = { '/w/src/app.ts': 'x' };
    useQuickOpenStore.setState({ results: [], resultsRoot: null });
    act(() => useQuickOpenStore.getState().openWith('#'));
    render(<QuickOpenModal />);
    expect(await screen.findAllByText('没有匹配的工作区符号')).toHaveLength(2); // 可见提示 + 常驻结果计数区
  });

  it('删掉 `#` 回到文件列表', async () => {
    act(() => useQuickOpenStore.getState().openWith('#'));
    render(<QuickOpenModal />);
    await waitFor(() => expect(optionTexts()).toHaveLength(6));
    type('note-042');
    await waitFor(() => expect(optionTexts()[0]).toContain('note-042.md'));
    expect(optionTexts()[0]).not.toContain('##');
  });
});
