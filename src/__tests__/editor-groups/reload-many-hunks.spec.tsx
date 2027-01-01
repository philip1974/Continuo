// BDD: editor-groups / 差异有十几万处的重载、「不保存」关闭不栈溢出(边界审计第 162 轮)
// @vitest-environment jsdom
// 第 162 轮 C 组:外部改写让一个干净文档产生十几万处互不相邻的改动(每隔一行改一个字)时,重载事务在
// codemirror-undo-history 的 reloadRanges 里 `Math.min(...next.map(...))` 展开超过引擎的实参上限 → RangeError,
// 视图套用重载失败(store 已是新内容、视图仍是旧内容)。
import { vi } from 'vitest';
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: { readFile: vi.fn(async () => ({ ok: true, data: '' })), writeFile: vi.fn(async () => ({ ok: true, data: undefined })), onDirChanged: vi.fn(() => vi.fn()) },
    shell: { openExternal: vi.fn() },
    debug: { moveUserBreakpoints: vi.fn(async () => ({ ok: true, data: [] })), setUserBreakpoint: vi.fn(async () => ({ ok: true, data: undefined })) },
  },
}));
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { EditorView } from '@codemirror/view';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

const F = '/w/data.csv';

function App(): ReactNode {
  const tab = useEditorStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  if (!tab) return null;
  return (
    <CodeEditor
      key={tab.id}
      tabId={tab.id}
      value={tab.content}
      reloadEpoch={tab.reloadEpoch ?? 0}
      fileName={tab.filePath}
      onChange={(v) => useEditorStore.getState().updateContent(tab.id, v)}
    />
  );
}

function view(): EditorView {
  const v = EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!);
  if (!v) throw new Error('no view');
  return v;
}

/** lines 行;changed = true 时每隔一行的值不同(lines / 2 处互不相邻的改动,行数不变)。 */
function csv(lines: number, changed: boolean): string {
  const out: string[] = [];
  for (let i = 0; i < lines; i++) out.push(changed && i % 2 === 0 ? `row${i},B` : `row${i},A`);
  return out.join('\n');
}

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    mode: 'source',
    viewRefs: new Map(),
  });
  clearEditorViewStates();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

afterEach(() => cleanup());

describe('外部改写产生十几万处改动的重载', () => {
  it.each([2_000, 400_000])('%i 行、每隔一行改一个字 → 视图套用重载,内容与 store 一致', (lines) => {
    useEditorStore.getState().openTab(createTab(F, csv(lines, false)));
    render(<App />);
    const next = csv(lines, true);
    let thrown: unknown = null;
    try {
      act(() => useEditorStore.getState().reloadFromDisk(F, next));
    } catch (err) {
      thrown = err;
    }
    expect(thrown === null ? null : String(thrown)).toBeNull();
    expect(useEditorStore.getState().tabs[0]!.content === next).toBe(true);
    expect(view().state.doc.toString() === next).toBe(true);
  }, 100_000);

  it.each([2_000, 400_000])('%i 行的文件在后台标签(缓存着编辑状态)时被这样改写 → store 换成新内容,切回后视图一致', (lines) => {
    const G = '/w/other.txt';
    useEditorStore.getState().openTab(createTab(F, csv(lines, false)));
    render(<App />);
    act(() => useEditorStore.getState().openTab(createTab(G, 'other')));
    const next = csv(lines, true);
    let thrown: unknown = null;
    try {
      act(() => useEditorStore.getState().reloadFromDisk(F, next));
    } catch (err) {
      thrown = err;
    }
    expect(thrown === null ? null : String(thrown)).toBeNull();
    expect(useEditorStore.getState().tabs.find((t) => t.id === F)!.content === next).toBe(true);
    act(() => useEditorStore.getState().switchTab(F));
    expect(view().state.doc.toString() === next).toBe(true);
  }, 100_000);

  it.each([2_000, 400_000])('%i 行的文件每隔一行改了一个字后「不保存」关闭:标签关闭,不抛错', (lines) => {
    const saved = csv(lines, false);
    const unsaved = csv(lines, true);
    useEditorStore.getState().openTab(createTab(F, saved));
    render(<App />);
    act(() => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: unsaved } }));
    expect(useEditorStore.getState().tabs[0]!.dirty).toBe(true);
    let thrown: unknown = null;
    try {
      act(() => useEditorStore.getState().closeTab(F));
    } catch (err) {
      thrown = err;
    }
    expect(thrown === null ? null : String(thrown)).toBeNull();
    expect(useEditorStore.getState().tabs).toHaveLength(0);
  }, 100_000);
});
