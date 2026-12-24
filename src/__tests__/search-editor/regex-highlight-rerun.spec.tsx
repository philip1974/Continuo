// @vitest-environment jsdom
// BDD: search-editor / 正则结果的高亮「跑过才算」:重新运行而结果未变也恢复;另存为 / 改名(tab id 换了)不丢(边界审计第 153 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SearchEvent } from '../../../electron/shared/workspace-search';

const h = vi.hoisted(() => ({
  start: vi.fn(async (_id: string, _q: unknown, _root?: string, _slot?: string): Promise<{ ok: true; data?: unknown }> => ({ ok: true })),
  cancel: vi.fn(async (_id: string) => ({ ok: true })),
  listeners: new Set<(e: unknown) => void>(),
}));
vi.mock('@/lib/announce', () => ({ announce: vi.fn() }));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: h.start,
      cancel: h.cancel,
      onEvent: (cb: (e: unknown) => void) => {
        h.listeners.add(cb);
        return () => h.listeners.delete(cb);
      },
    },
  },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { settingItems: new Map() }, openFileInEditor: vi.fn(), openUntitledInEditor: vi.fn() }));
vi.mock('@/shell/dock/explorer-editor-drop', () => ({ takeSideEditorGroup: vi.fn(() => 'side-group') }));

import { setLocale } from '@/i18n';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';
import { SearchEditor } from '@/panels/SearchEditor/SearchEditor';
import { resetSearchEditorRunsForTest, serializeSearchEditor } from '@/panels/SearchEditor/search-editor-serialization';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';

const UNTITLED = 'untitled:Search-1';
const st = () => useEditorStore.getState();

/** 渲染第一个 tab(id 随另存为 / 改名变化)。 */
function mount(id: string, content: string) {
  useEditorStore.setState({
    tabs: [createTab(id, content)],
    activeTabId: id,
    groups: [{ id: PRIMARY_EDITOR_GROUP_ID, tabIds: [id], activeTabId: id }],
    activeGroupId: PRIMARY_EDITOR_GROUP_ID,
  });
  const Live = () => {
    const tab = useEditorStore((s) => s.tabs[0])!;
    return <SearchEditor tabId={tab.id} filePath={tab.filePath ?? tab.id} content={tab.content} />;
  };
  return render(<Live />);
}

const queryBox = () => screen.getByRole('textbox', { name: 'Search' });
const emit = (e: SearchEvent) =>
  act(async () => {
    for (const l of [...h.listeners]) l(e);
    await Promise.resolve();
  });

async function run() {
  fireEvent.keyDown(queryBox(), { key: 'Enter' });
  const id = h.start.mock.calls.at(-1)![0];
  await emit({
    searchId: id,
    kind: 'files',
    files: [
      {
        path: '/w/a.txt',
        relPath: 'a.txt',
        matches: [{ line: 2, column: 5, length: 3, preview: '', previewStart: 0, previewLength: 0 }],
        lines: [[2, 'two foo']],
      },
    ],
  });
  await emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
}

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  setLocale('en');
  useWorkspaceStore.setState({ root: '/w' });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  h.listeners.clear();
  useSettingsValuesStore.setState({ values: {} } as never);
  useWorkspaceStore.setState({ root: null });
});

describe('正则搜索结果的命中高亮(本会话跑过才重算)', () => {
  it('从磁盘打开后重新运行,结果与文件里的一样(工作区没变)→ 命中高亮应恢复', async () => {
    // 先在一个标签里跑出结果,得到与磁盘文件一致的内容
    mount(UNTITLED, serializeSearchEditor({ query: 'fo+', isRegexp: true }, ''));
    await run();
    const saved = st().tabs[0]!.content;
    expect(document.querySelector('.cm-searchMatch')?.textContent).toBe('foo');
    cleanup();
    h.listeners.clear();
    resetSearchEditorRunsForTest(); // 相当于重启应用

    // 从磁盘打开同样的内容(本会话没跑过):先不高亮(设计如此)
    mount('/w/s.code-search', saved);
    expect(document.querySelector('.cm-searchMatch')).toBeNull();
    // 重新运行,结果与文件内容完全一样
    await run();
    expect(st().tabs[0]!.content).toBe(saved);
    expect(document.querySelector('.cm-searchMatch')?.textContent).toBe('foo');
  });

  it('跑过正则搜索(有高亮)的未保存搜索编辑器「另存为」(tab id 换成新路径)→ 高亮不应消失', async () => {
    mount(UNTITLED, serializeSearchEditor({ query: 'fo+', isRegexp: true }, ''));
    await run();
    expect(document.querySelector('.cm-searchMatch')?.textContent).toBe('foo');
    act(() => st().retargetTab(UNTITLED, '/w/saved.code-search'));
    expect(st().tabs[0]!.id).toBe('/w/saved.code-search');
    expect(document.querySelector('.cm-searchMatch')?.textContent).toBe('foo');
  });
});
