// @vitest-environment jsdom
// BDD: markdown-outline 第 4 条「聚焦到大纲视图」(第 137 轮 A1,第 139 轮 A2 改)—— 请求只兑现一次,在本次请求对应的解析结束时
// 兑现(VSCode outlinePane.focus():`_editorControlChangePromise.then(() => { super.focus(); this._tree?.domFocus(); })`,
// 无超时):解析完 → 焦点进树;解析失败 / 无大纲 / 没有标题 / 解析中换文档 → 请求作废、焦点不动(VSCode 此时 `_tree` 为 undefined
// 或无符号时树 display:none;`super.focus()` 对无 tabindex 的 `.pane` 无效);收起大纲 / 隐藏侧栏 → 作废,之后再展开 / 显示 /
// 解析完都不抢焦点。解析失败显示「无法提供大纲信息」,不永远停在解析中。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 22,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 22, size: 22, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

/** 解析由测试逐个放行(resolve 用真解析器的结果;reject 模拟解析失败)。 */
const pending: { source: string; resolve: () => Promise<void>; reject: () => void }[] = [];
vi.mock('@/panels/Editor/markdown-outline-model', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/panels/Editor/markdown-outline-model')>();
  return {
    ...orig,
    cachedMarkdownOutline: () => undefined,
    releaseMarkdownOutlineParse: async () => {},
    markdownOutlineOf: (source: string) =>
      new Promise((resolve, reject) => {
        pending.push({
          source,
          resolve: async () => resolve(await orig.markdownOutlineOf(source)),
          reject: () => reject(new Error('parse failed')),
        });
      }),
  };
});

import { OutlineSection } from '@/panels/Outline/OutlineView';
import { __resetOutlineStoreForTest, useOutlineStore } from '@/panels/Outline/outline-store';
import { focusOutlineView } from '@/panels/Outline/outline-commands';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useLayoutUiStore } from '@/stores/layout-ui.store';
import { ExplorerVisibleContext } from '@/panels/Explorer/visibility';
import { focusLastSidebarView, noteSidebarFocus } from '@/shell/focus-parts';

const DOC = '# Intro\n\ntext\n\n## Setup\n';
const views: EditorView[] = [];

function mountEditor(path: string, doc = DOC): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const v = new EditorView({ state: EditorState.create({ doc }), parent });
  useEditorStore.getState().openTab(createTab(path, doc));
  useEditorStore.getState().registerView(path, v, 'editor');
  views.push(v);
  return v;
}

/** 同 ExplorerSidebar:侧栏隐藏时(保活)大纲收到 visible=false。 */
function Sidebar() {
  const open = useLayoutUiStore((s) => s.sidebarOpen);
  return (
    <ExplorerVisibleContext.Provider value={open}>
      <OutlineSection />
    </ExplorerVisibleContext.Provider>
  );
}

const items = () => screen.queryAllByRole('treeitem');
/** 聚焦请求已兑现 / 作废。 */
const requestSettled = () => {
  const s = useOutlineStore.getState();
  return s.focusHandled === s.focusRequest;
};
/** 放行最近一次解析请求。 */
const settle = async (ok = true) => {
  await waitFor(() => expect(pending.length).toBeGreaterThan(0));
  const p = pending.splice(0).at(-1)!;
  await act(async () => (ok ? p.resolve() : p.reject()));
};

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  pending.length = 0;
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
    mode: 'source',
  });
  useLayoutUiStore.setState({ sidebarOpen: true });
  __resetOutlineStoreForTest();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const v of views.splice(0)) {
    v.dom.remove();
    v.destroy();
  }
});

describe('「聚焦到大纲视图」请求的兑现与作废', () => {
  it('解析中发出 → 本次解析完成时焦点进树(只一次:之后重解析不再抢焦点)', async () => {
    const v = mountEditor('/w/a.md');
    render(<Sidebar />);
    v.focus();
    act(() => focusOutlineView());
    await settle();
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(document.activeElement).toBe(screen.getByRole('tree'));
    v.focus();
    act(() => useEditorStore.getState().updateContent('/w/a.md', `${DOC}\n## More\n`));
    await settle();
    await waitFor(() => expect(items()).toHaveLength(3));
    expect(v.hasFocus).toBe(true);
  });

  it('解析失败 → 显示「无法提供大纲信息」(不停在解析中),请求作废、焦点不动(分区不可聚焦);切到 b.md 解析完不抢焦点', async () => {
    const a = mountEditor('/w/a.md');
    render(<Sidebar />);
    a.focus();
    act(() => focusOutlineView());
    await settle(false);
    await waitFor(() => expect(document.querySelector('[data-outline-empty]')?.textContent).toBe('活动编辑器无法提供大纲信息。'));
    await waitFor(() => expect(requestSettled()).toBe(true));
    expect(a.hasFocus).toBe(true);
    expect(screen.getByRole('region', { name: '大纲' }).hasAttribute('tabindex')).toBe(false);
    const b = mountEditor('/w/b.md', '# B\n');
    b.focus();
    await settle();
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(b.hasFocus).toBe(true);
  });

  it('解析中换文档 → 作废、焦点不动(VSCode 取消旧大纲,树已销毁,`.pane` 无 tabindex);b.md 解析完不抢焦点', async () => {
    const a = mountEditor('/w/a.md');
    render(<Sidebar />);
    a.focus();
    act(() => focusOutlineView());
    await waitFor(() => expect(pending).toHaveLength(1));
    mountEditor('/w/b.md', '# B\n');
    await waitFor(() => expect(requestSettled()).toBe(true));
    expect(a.hasFocus).toBe(true);
    await settle();
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(a.hasFocus).toBe(true);
  });

  it('解析中收起大纲 → 作废:之后手动展开、解析完不抢焦点', async () => {
    const v = mountEditor('/w/a.md');
    render(<Sidebar />);
    v.focus();
    act(() => focusOutlineView());
    await waitFor(() => expect(pending).toHaveLength(1));
    const header = screen.getByRole('button', { name: '大纲' });
    fireEvent.click(header);
    v.focus();
    fireEvent.click(header);
    await settle();
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(v.hasFocus).toBe(true);
  });

  it('解析中隐藏侧栏(⌘B)再显示 → 作废:解析完不抢焦点(⌘B 显示侧栏不抢焦点)', async () => {
    const v = mountEditor('/w/a.md');
    render(<Sidebar />);
    v.focus();
    act(() => focusOutlineView());
    await waitFor(() => expect(pending).toHaveLength(1));
    act(() => useLayoutUiStore.getState().toggleSidebar());
    act(() => useLayoutUiStore.getState().toggleSidebar());
    v.focus();
    await settle();
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(v.hasFocus).toBe(true);
  });

  it('活动编辑器提供不了大纲(非 Markdown)→ 请求作废、焦点不动(VSCode 显示消息,没有树)', async () => {
    const v = mountEditor('/w/a.txt', 'plain');
    render(<Sidebar />);
    v.focus();
    act(() => focusOutlineView());
    await waitFor(() => expect(requestSettled()).toBe(true));
    expect(v.hasFocus).toBe(true);
  });

  it('Markdown 没有标题 → 请求作废、焦点不动(VSCode 无符号时树 display:none,domFocus 落不上)', async () => {
    const v = mountEditor('/w/c.md', 'plain text\n');
    render(<Sidebar />);
    v.focus();
    act(() => focusOutlineView());
    await settle();
    await waitFor(() => expect(requestSettled()).toBe(true));
    expect(v.hasFocus).toBe(true);
  });

  it('⇧⌘E / ⌘0 回到上次获焦的大纲时大纲还在解析(侧栏隐藏期间换了文档)→ 焦点先进大纲,解析完聚焦树的第一行;解析失败 → 请求作废', async () => {
    mountEditor('/w/a.md');
    useOutlineStore.getState().setExpanded(true);
    render(
      <aside data-workbench-part="sidebar">
        <Sidebar />
      </aside>,
    );
    await settle();
    await waitFor(() => expect(items()).toHaveLength(2));
    const tree = screen.getByRole('tree');
    tree.focus();
    noteSidebarFocus(tree);
    const b = mountEditor('/w/b.md', '# B\n\n## B2\n');
    b.focus();
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(screen.getByRole('tree').getAttribute('aria-busy')).toBe('true');
    act(() => expect(focusLastSidebarView()).toBe(true));
    expect(document.activeElement).toBe(screen.getByRole('tree'));
    await settle();
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(document.activeElement).toBe(screen.getByRole('tree'));
    expect(screen.getAllByRole('treeitem')[0]!.getAttribute('aria-selected')).toBe('true');
    expect(requestSettled()).toBe(true);
    // 再换文档、解析失败 → 请求作废(不永远挂起)
    mountEditor('/w/c.md', '# C\n');
    await waitFor(() => expect(pending).toHaveLength(1));
    act(() => expect(focusLastSidebarView()).toBe(true));
    await settle(false);
    await waitFor(() => expect(requestSettled()).toBe(true));
  });

  // 第 274 轮 A1:回到解析中的大纲树后,新文档确定无内容(没有标题)/ 解析失败 → 树被空状态替换、卸载,焦点不留在 body,
  // 回退文件树(同 lastViewTarget「确定无内容 → 文件树」);焦点已被用户移走 → 不抢
  describe.each([
    ['没有标题', true],
    ['解析失败', false],
  ] as const)('回到解析中的大纲后新文档%s', (_label, ok) => {
    async function setup() {
      mountEditor('/w/a.md');
      useOutlineStore.getState().setExpanded(true);
      render(
        <aside data-workbench-part="sidebar">
          <div role="treeitem" tabIndex={0} aria-selected="false" data-testid="file-row">
            a.md
          </div>
          <Sidebar />
        </aside>,
      );
      await settle();
      await waitFor(() => expect(items()).toHaveLength(3));
      const tree = screen.getByRole('tree');
      tree.focus();
      noteSidebarFocus(tree);
      const n = mountEditor('/w/n.md', 'plain text\n');
      n.focus();
      await waitFor(() => expect(pending).toHaveLength(1));
      act(() => expect(focusLastSidebarView()).toBe(true));
      expect(document.activeElement?.getAttribute('aria-busy')).toBe('true');
      return n;
    }

    it('焦点仍在解析中的树 → 解析完回退文件树(不落 body)', async () => {
      await setup();
      await settle(ok);
      await waitFor(() => expect(requestSettled()).toBe(true));
      expect(document.querySelector('[data-outline-empty]')).not.toBeNull();
      expect(document.activeElement).toBe(screen.getByTestId('file-row'));
    });

    it('解析期间焦点已移回编辑器 → 解析完不抢焦点', async () => {
      const n = await setup();
      n.focus();
      await settle(ok);
      await waitFor(() => expect(requestSettled()).toBe(true));
      expect(n.hasFocus).toBe(true);
    });
  });

  it('无超时:请求发出后很久(1 分钟)才解析完 → 照样聚焦树(VSCode 只等 promise,大文档首次解析可超过数秒)', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const v = mountEditor('/w/a.md');
    render(<Sidebar />);
    v.focus();
    act(() => focusOutlineView());
    await waitFor(() => expect(pending).toHaveLength(1));
    now.mockReturnValue(1_000_000 + 60_000);
    await settle();
    await waitFor(() => expect(items()).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('tree')));
  });
});
