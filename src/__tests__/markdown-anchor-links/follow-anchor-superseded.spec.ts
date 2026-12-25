// @vitest-environment jsdom
// BDD: markdown-anchor-links / 带片段的跨文件链接读盘在途时用户已选了别的编辑器:不把用户拉回去(边界审计第 206 轮)
// 点带 `#片段` 的跨文件链接,目标读盘在途时用户已选了别的编辑器(又点了另一条链接 / 在 tab 栏切走):读完后只在后台加入标签,
// 不把用户拉回去(与不带片段的链接、openFileByPath 的用户激活代际同口径)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';

const mocks = vi.hoisted(() => ({ readFile: vi.fn() }));
vi.mock('../../panels/Editor/editor-file-deps', () => ({
  editorFileDeps: { fs: { readFile: mocks.readFile, writeFile: vi.fn() } },
}));
vi.mock('../../panels/Editor/editor-engine-loaders', async (orig) => ({
  ...(await orig<object>()),
  preloadCodeEditorEngine: () => Promise.resolve(),
}));

import { createTab, groupActiveTabIdOf, useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { resetNavigationHistory } from '@/panels/Editor/navigation-history';
import { openFileByPath } from '@/panels/Editor/editor-file-actions';
import { editorFileDeps } from '@/panels/Editor/editor-file-deps';
import { resolveLink } from '@/panels/Editor/link-resolve';
import { followMarkdownFileLink, linkRootFolder } from '@/panels/Editor/markdown-link-follow';
import { __resetMarkdownRevealForTest } from '@/panels/Editor/markdown-reveal-registry';

const DOC_PATH = '/w/doc.md';
const OTHER_PATH = '/w/sub/other.md';
const THIRD_PATH = '/w/sub/third.md';
const DOC = '[b](./sub/other.md#section-b) [plain](./sub/other.md) [third](./sub/third.md)\n';
const OTHER = ['# Other', ...Array.from({ length: 80 }, (_, i) => `filler ${i + 1}`), '## Section B', 'b body', ''].join('\n');
const THIRD = '# Third\n';
type ReadResult = { ok: true; data: string } | { ok: false; code: string; message: string };

const st = () => useEditorStore.getState();
const active = (): string | null => groupActiveTabIdOf(st(), st().activeGroupId);

const views = new Map<string, EditorView>();
function mountView(tab: string, doc: string): void {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({ state: EditorState.create({ doc }), parent });
  st().registerView(tab, view, 'editor');
  views.set(tab, view);
}
/** 编辑器面板的替身:活动 tab 变了 → 挂载其源码视图。 */
function autoMount(): () => void {
  return useEditorStore.subscribe((s, prev) => {
    const id = s.activeTabId;
    if (id === prev.activeTabId || !id || views.has(id)) return;
    const tab = s.tabs.find((t) => t.id === id);
    queueMicrotask(() => {
      if (tab && !views.has(id)) mountView(id, tab.content);
    });
  });
}

/** EditorPanel handleLinkClick 的同一路由。 */
function click(href: string): Promise<boolean> {
  const current = active();
  const target = resolveLink(href, current, linkRootFolder(current));
  if (target?.kind !== 'file') throw new Error(`not a file link: ${href}`);
  return followMarkdownFileLink(target, current, (p, o) => openFileByPath(p, editorFileDeps, o));
}

/** other.md 的读盘挂起,返回放行函数;third.md 立即读到。 */
function holdOtherRead(): () => void {
  let release: (r: ReadResult) => void = () => {};
  const pending = new Promise<ReadResult>((resolve) => {
    release = resolve;
  });
  mocks.readFile.mockImplementation(
    async (p: string): Promise<ReadResult> =>
      p === OTHER_PATH ? pending : p === THIRD_PATH ? { ok: true, data: THIRD } : { ok: false, code: 'FS_NOT_FOUND', message: 'nope' },
  );
  return () => release({ ok: true, data: OTHER });
}

let stopAutoMount: () => void = () => {};

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  mocks.readFile.mockReset();
  useWorkspaceStore.setState({ root: null });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
    mode: 'source',
  });
  resetNavigationHistory();
  __resetMarkdownRevealForTest();
  st().openTab(createTab(DOC_PATH, DOC));
  mountView(DOC_PATH, DOC);
  stopAutoMount = autoMount();
});

afterEach(async () => {
  stopAutoMount();
  await Promise.resolve();
  for (const [tab, view] of views) {
    st().unregisterView(tab, view);
    view.dom.remove();
    view.destroy();
  }
  views.clear();
});

describe('带片段的跨文件链接:目标读盘期间用户已选了别的编辑器', () => {
  it('对照:不带片段的链接读盘慢,期间又点了另一条链接 → 停在后点的文件', async () => {
    const release = holdOtherRead();
    const first = click('./sub/other.md');
    await vi.waitFor(() => expect(mocks.readFile).toHaveBeenCalledWith(OTHER_PATH));
    await click('./sub/third.md');
    expect(active()).toBe(THIRD_PATH);
    release();
    await first;
    expect(active()).toBe(THIRD_PATH);
  });

  it('带片段的链接读盘慢,期间又点了另一条链接 → 停在后点的文件,不被先点的拉回', async () => {
    const release = holdOtherRead();
    const first = click('./sub/other.md#section-b');
    await vi.waitFor(() => expect(mocks.readFile).toHaveBeenCalledWith(OTHER_PATH));
    await click('./sub/third.md');
    expect(active()).toBe(THIRD_PATH);
    release();
    await first;
    expect(active()).toBe(THIRD_PATH);
    // 先点的文件照常在后台加入标签
    expect(st().tabs.map((t) => t.filePath)).toContain(OTHER_PATH);
  });

  it('带片段的链接读盘慢,期间用户在 tab 栏切到别的 tab → 留在用户切到的 tab', async () => {
    st().openTab(createTab(THIRD_PATH, THIRD));
    st().switchTab(DOC_PATH);
    const release = holdOtherRead();
    const first = click('./sub/other.md#section-b');
    await vi.waitFor(() => expect(mocks.readFile).toHaveBeenCalledWith(OTHER_PATH));
    st().switchTab(THIRD_PATH);
    release();
    await first;
    expect(active()).toBe(THIRD_PATH);
  });
});
