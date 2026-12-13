// @vitest-environment jsdom
// BDD: search-editor / 5 搜索视图里的入口:结果计数后的「在编辑器中打开」链接(tooltip 带键位)、⌘Enter / Alt+Enter(有结果时)、
// 「打开新的搜索编辑器」按钮(带上视图选项、不带查询)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/co-api', () => ({
  coApi: { search: { start: vi.fn(async () => ({ ok: true })), cancel: vi.fn(async () => ({ ok: true })), onEvent: () => () => {} } },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { settingItems: new Map() }, openFileInEditor: vi.fn() }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 22,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 22, size: 22 })),
    scrollToIndex: () => {},
    measureElement: () => {},
  }),
}));

import { setLocale } from '@/i18n';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useEditorStore } from '@/stores/editor.store';
import { SearchPanel } from '@/panels/Search/SearchPanel';
import { __resetSearchForTest, useSearchStore } from '@/panels/Search/search-store';
import { parseSerializedSearchEditor } from '@/panels/SearchEditor/search-editor-serialization';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';

const st = () => useEditorStore.getState();
const activeConfig = () => parseSerializedSearchEditor(st().tabs.find((t) => t.id === st().activeTabId)!.content).config;
const MATCH = { line: 1, column: 1, length: 3, preview: 'foo', previewStart: 0, previewLength: 3 };

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  setLocale('en');
  useWorkspaceStore.setState({ root: '/w' });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: PRIMARY_EDITOR_GROUP_ID, tabIds: [], activeTabId: null }],
    activeGroupId: PRIMARY_EDITOR_GROUP_ID,
  });
});
afterEach(() => {
  cleanup();
  __resetSearchForTest();
  vi.unstubAllGlobals();
  useWorkspaceStore.setState({ root: null });
});

function withResults() {
  useSearchStore.setState({
    pattern: 'foo',
    matchCase: true,
    exclude: 'dist',
    status: 'done',
    files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: [MATCH] }],
    resultCount: 1,
  });
  render(<SearchPanel />);
}

describe('搜索视图里的入口', () => {
  it('结果计数后的「Open in editor」→ 按视图的查询与选项新建搜索编辑器;tooltip 带键位', () => {
    withResults();
    const link = screen.getByRole('button', { name: 'Open in editor' });
    expect(link.getAttribute('title')).toBe(
      `Copy current search results to an editor (${detectPlatform() === 'mac' ? '⌘Enter' : 'Alt+Enter'})`,
    );
    fireEvent.click(link);
    expect(st().activeTabId).toBe('untitled:Search-1');
    expect(activeConfig()).toMatchObject({ query: 'foo', isCaseSensitive: true, filesToExclude: 'dist', showIncludesExcludes: true });
  });

  it('查询框里 ⌘Enter(Windows / Linux Alt+Enter)同;没有结果时照常是 Enter', () => {
    withResults();
    const mac = detectPlatform() === 'mac';
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search' }), { key: 'Enter', metaKey: mac, altKey: !mac });
    expect(st().activeTabId).toBe('untitled:Search-1');
    cleanup();
    __resetSearchForTest();
    useSearchStore.setState({ pattern: 'foo' });
    render(<SearchPanel />);
    expect(screen.queryByRole('button', { name: 'Open in editor' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search' }), { key: 'Enter', metaKey: mac, altKey: !mac });
    expect(st().tabs).toHaveLength(1);
  });

  it('「Open New Search Editor」:带上视图选项,不带视图的查询', () => {
    withResults();
    fireEvent.click(screen.getByRole('button', { name: 'Open New Search Editor' }));
    expect(activeConfig()).toMatchObject({ query: '', isCaseSensitive: true, filesToExclude: 'dist' });
  });
});
