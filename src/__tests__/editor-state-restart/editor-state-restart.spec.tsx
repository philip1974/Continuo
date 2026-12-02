// @vitest-environment jsdom
// 编辑器状态跨重启 / 切 tab 保持(VSCode:编辑器视图状态与图片预览缩放随会话恢复)。见同目录 README.md。
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState, type Extension, type SelectionRange } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
const mocks = vi.hoisted(() => ({ readImage: vi.fn() }));
vi.mock('../../lib/co-api', () => ({ coApi: { fs: { readImage: mocks.readImage } } }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { ImageViewer } from '../../panels/Editor/ImageViewer';
import { renderedLineTop, restoredTopLineScroll, restoredTopLineScrollHandler } from '../../panels/Editor/codemirror-mode-anchor';
import { revealRecheck } from '../../panels/Editor/codemirror-reveal-recheck';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import {
  clearEditorViewStates,
  markdownScrollTopOf,
  saveMarkdownScrollTop,
} from '../../panels/Editor/editor-view-state-cache';
import {
  hydrateEditorTabs,
  hydrateStores,
  initExplorerPersistence,
  snapshotFromStores,
  flushExplorerPersistence,
  type EditorSessionFsApi,
  type ExplorerPersistApi,
  type ExplorerSnapshot,
} from '../../lib/persist/explorer-persist';
import {
  EDITOR_VIEW_STATES_MAX,
  ExplorerSchemaV3,
  ExplorerWritableSnapshotSchema,
} from '../../../electron/shared/explorer-persistence-schema';

const TEXT = 'l1\nl2\nl3\nl4\nl5\n';
const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

type EditorSession = NonNullable<ExplorerSnapshot['windows'][number]['editor']>;

function snapWith(editor: EditorSession, root: string | null = null): ExplorerSnapshot {
  return {
    version: 3,
    workspace: { recentRoots: [] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    windows: [
      {
        windowSeq: 0,
        workspace: { root },
        explorer: { activePath: null, expandedPaths: [], sort: { by: 'name', reverse: false } },
        editor,
      },
    ],
  };
}

function fsOf(files: Record<string, string>): EditorSessionFsApi {
  return {
    readFile: vi.fn(async (p: string) =>
      files[p] === undefined
        ? { ok: false as const, code: 'FS_ENOENT', message: 'nf' }
        : { ok: true as const, data: files[p]! },
    ),
  };
}

function mountCode(tabId: string, value: string) {
  const r = render(<CodeEditor key={tabId} tabId={tabId} value={value} fileName={tabId} onChange={() => {}} />);
  const view = useEditorStore.getState().viewRefs.get(tabId) as EditorView;
  return { ...r, view };
}

/** 渲染并加载一张 640x480 的图(适应时宽 320 = 50%)。 */
async function mountImage(tabId: string) {
  const r = render(<ImageViewer key={tabId} tabId={tabId} filePath={tabId} />);
  await act(async () => {
    await Promise.resolve();
  });
  const viewer = r.container.querySelector<HTMLElement>('[data-image-viewer]')!;
  const img = viewer.querySelector('img')!;
  Object.defineProperty(img, 'naturalWidth', { value: 640 });
  Object.defineProperty(img, 'naturalHeight', { value: 480 });
  Object.defineProperty(img, 'clientWidth', { configurable: true, value: 320 });
  fireEvent.load(img);
  return { ...r, viewer, img };
}

const zoomLabel = () => screen.getByText(/640x480/).textContent ?? '';

beforeEach(() => {
  // jsdom 无布局:CodeMirror 的 scrollIntoView 量 Range 矩形
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  clearEditorViewStates();
  mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: DATA_URL, size: 2048 } });
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source', viewRefs: new Map() });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('磁盘契约:editor 段的视图状态与 Markdown 模式(读≡写同一 schema、上限对称)', () => {
  const both = [ExplorerWritableSnapshotSchema, ExplorerSchemaV3] as const;

  it('旧快照(无 viewStates / mode)读写都仍合法', () => {
    const snap = snapWith({ openFilePaths: ['/w/a.ts'], activePath: '/w/a.ts' });
    for (const s of both) expect(s.safeParse(snap).success).toBe(true);
  });

  it('含光标 / 首行 / Markdown 滚动 / 图片缩放的条目与非默认模式合法', () => {
    const snap = snapWith({
      openFilePaths: ['/w/a.ts', '/w/b.md', '/w/c.png'],
      activePath: '/w/a.ts',
      mode: 'preview',
      viewStates: [
        { path: '/w/a.ts', selection: { anchor: 3, head: 5 }, topLine: 2, topOffset: 20.5 },
        { path: '/w/b.md', scrollTop: 120.5 },
        { path: '/w/c.png', image: { scale: 2, scrollLeft: 10, scrollTop: 20 } },
        { path: '/w/d.png', image: { scale: 'fit', scrollLeft: 0, scrollTop: 0 } },
      ],
    });
    for (const s of both) expect(s.safeParse(snap).success).toBe(true);
  });

  it.each([
    ['负偏移', { path: '/w/a', selection: { anchor: -1, head: 0 } }],
    ['非整数偏移', { path: '/w/a', selection: { anchor: 1.5, head: 0 } }],
    ['首行 0', { path: '/w/a', topLine: 0 }],
    ['负滚动', { path: '/w/a', scrollTop: -1 }],
    ['负行内偏移', { path: '/w/a', topLine: 2, topOffset: -1 }],
    ['缩放越界', { path: '/w/a', image: { scale: 100, scrollLeft: 0, scrollTop: 0 } }],
    ['未知字段', { path: '/w/a', cursor: 1 }],
  ])('畸形条目(%s)读写都拒', (_name, entry) => {
    const snap = snapWith({ openFilePaths: [], activePath: null, viewStates: [entry as never] });
    for (const s of both) expect(s.safeParse(snap).success).toBe(false);
  });

  it(`viewStates 超过 ${EDITOR_VIEW_STATES_MAX} 条读写都拒`, () => {
    const many = Array.from({ length: EDITOR_VIEW_STATES_MAX + 1 }, (_, i) => ({ path: `/w/${i}`, topLine: 1 }));
    const ok = snapWith({ openFilePaths: [], activePath: null, viewStates: many.slice(0, -1) });
    const over = snapWith({ openFilePaths: [], activePath: null, viewStates: many });
    for (const s of both) {
      expect(s.safeParse(ok).success).toBe(true);
      expect(s.safeParse(over).success).toBe(false);
    }
  });
});

describe('写快照:打开中的 tab 的视图状态 + 非默认模式', () => {
  it('CodeMirror 活动视图 → 记选区与顶部可见行;已卸载 tab 取缓存;Markdown 滚动取缓存', () => {
    useEditorStore.setState({
      tabs: [createTab('/w/a.ts', TEXT), createTab('/w/b.ts', TEXT), createTab('/w/c.md', '# c')],
      activeTabId: '/w/a.ts',
    });
    const b = mountCode('/w/b.ts', TEXT);
    b.view.dispatch({ selection: { anchor: 4 } });
    b.unmount();
    const a = mountCode('/w/a.ts', TEXT);
    a.view.dispatch({ selection: { anchor: 1, head: 7 } });
    saveMarkdownScrollTop('/w/c.md', 333);

    const ed = snapshotFromStores().windows[0]!.editor!;
    expect(ed.viewStates).toEqual([
      { path: '/w/a.ts', selection: { anchor: 1, head: 7 }, topLine: 1 },
      { path: '/w/b.ts', selection: { anchor: 4, head: 4 }, topLine: 1 },
      { path: '/w/c.md', scrollTop: 333 },
    ]);
    expect(ExplorerWritableSnapshotSchema.safeParse(snapshotFromStores()).success).toBe(true);
  });

  it('滚动后 → topLine 记的是顶部可见行(按滚动位置,而非光标行)', () => {
    const long = Array.from({ length: 200 }, (_, i) => `line${i + 1}`).join('\n');
    useEditorStore.setState({ tabs: [createTab('/w/long.ts', long)], activeTabId: '/w/long.ts' });
    const { view } = mountCode('/w/long.ts', long);
    const lineHeight = view.defaultLineHeight;
    view.scrollDOM.scrollTop = lineHeight * 50;
    const entry = snapshotFromStores().windows[0]!.editor!.viewStates![0]!;
    expect(entry.selection).toEqual({ anchor: 0, head: 0 });
    expect(entry.topLine).toBeGreaterThan(40);
  });

  it('滚动后 → 另记视口顶在顶部可见行行块里的偏移(topOffset,px);未滚动(偏移 0)不写', () => {
    const long = Array.from({ length: 200 }, (_, i) => `line${i + 1}`).join('\n');
    useEditorStore.setState({ tabs: [createTab('/w/long.ts', long)], activeTabId: '/w/long.ts' });
    const { view } = mountCode('/w/long.ts', long);
    expect(snapshotFromStores().windows[0]!.editor!.viewStates![0]!.topOffset).toBeUndefined();
    view.scrollDOM.scrollTop = view.defaultLineHeight * 50 + 3;
    const entry = snapshotFromStores().windows[0]!.editor!.viewStates![0]!;
    const top = view.lineBlockAt(view.state.doc.line(entry.topLine!).from).top;
    expect(entry.topOffset).toBeCloseTo(view.scrollDOM.scrollTop - top, 5);
    expect(entry.topOffset).toBeGreaterThan(0);
    expect(ExplorerWritableSnapshotSchema.safeParse(snapshotFromStores()).success).toBe(true);
  });

  it('无任何视图状态 / 模式为默认 source → 不写这两个字段(旧形态不变)', () => {
    useEditorStore.setState({ tabs: [createTab('/w/a.ts', TEXT)], activeTabId: '/w/a.ts' });
    expect(snapshotFromStores().windows[0]!.editor).toEqual({ openFilePaths: ['/w/a.ts'], activePath: '/w/a.ts' });
  });

  it('模式切到 edit / preview → 写 mode', () => {
    useEditorStore.setState({ mode: 'preview' });
    expect(snapshotFromStores().windows[0]!.editor!.mode).toBe('preview');
  });

  it('插件打开的 tab 不写视图状态(与 openFilePaths 同口径)', () => {
    useEditorStore.setState({
      tabs: [{ ...createTab('/w/p.md', '# p'), pluginOpenedPath: '/w/p.md' }],
      activeTabId: '/w/p.md',
    });
    saveMarkdownScrollTop('/w/p.md', 50);
    expect(snapshotFromStores().windows[0]!.editor!.viewStates).toBeUndefined();
  });

  it(`条目数守写入上限(${EDITOR_VIEW_STATES_MAX}),写出的快照仍过 schema`, async () => {
    // 上次会话恢复出的状态(seed)可覆盖每个恢复的 tab,不受内存缓存 50 条 LRU 约束;再叠加本次会话的 Markdown 滚动
    const paths = Array.from({ length: EDITOR_VIEW_STATES_MAX }, (_, i) => `/w/${i}.ts`);
    const snap = snapWith({
      openFilePaths: paths,
      activePath: null,
      viewStates: paths.map((p) => ({ path: p, selection: { anchor: 0, head: 0 }, topLine: 1 })),
    });
    await hydrateEditorTabs(snap, fsOf(Object.fromEntries(paths.map((p) => [p, 'x']))));
    for (let i = 0; i < 10; i++) {
      useEditorStore.getState().openTab(createTab(`/w/extra${i}.md`, '#'));
      saveMarkdownScrollTop(`/w/extra${i}.md`, 5);
    }
    const out = snapshotFromStores();
    expect(out.windows[0]!.editor!.viewStates!.length).toBe(EDITOR_VIEW_STATES_MAX);
    expect(ExplorerWritableSnapshotSchema.safeParse(out).success).toBe(true);
  });
});

/**
 * 挂载时给出的初始滚动目标 → 交给视图的 scrollHandler(jsdom 无布局,CodeMirror 不会自己应用初始滚动),返回处理后的
 * scrollTop;没有 handler 接手(按字符矩形对齐的普通 scrollIntoView)→ null。
 */
function applyInitialScroll(view: EditorView, spy: { mock: { calls: unknown[][] } }): number | null {
  for (const [target] of spy.mock.calls) {
    if (typeof target === 'number') continue;
    for (const handle of view.state.facet(EditorView.scrollHandler)) {
      if (handle(view, target as never, { x: 'nearest', y: 'start', xMargin: 5, yMargin: 5 })) return view.scrollDOM.scrollTop;
    }
  }
  return null;
}

async function mountSeeded(viewState: Record<string, unknown>, text = TEXT) {
  const spy = vi.spyOn(EditorView, 'scrollIntoView');
  await hydrateEditorTabs(
    snapWith({
      openFilePaths: ['/w/a.ts'],
      activePath: '/w/a.ts',
      viewStates: [{ path: '/w/a.ts', selection: { anchor: 0, head: 0 }, ...viewState }],
    }),
    fsOf({ '/w/a.ts': text }),
  );
  const { view } = mountCode('/w/a.ts', text);
  return { view, applyScroll: () => applyInitialScroll(view, spy) };
}

describe('恢复:tab 恢复后按快照定位', () => {
  it('CodeMirror:首次挂载用快照的选区,滚动还原为「首行行块顶 + 行内偏移」(VSCode firstPosition + firstPositionDeltaTop)', async () => {
    const { view, applyScroll } = await mountSeeded({ selection: { anchor: 6, head: 8 }, topLine: 4, topOffset: 7 });
    expect(view.state.selection.main.anchor).toBe(6);
    expect(view.state.selection.main.head).toBe(8);
    expect(applyScroll()).toBeCloseTo(view.lineBlockAt(view.state.doc.line(4).from).top + 7, 5);
  });

  it('首行为第 1 行、无行内偏移(未滚动过)→ scrollTop 0(不越过内容区上内边距);别的滚动请求不接手', async () => {
    const { view, applyScroll } = await mountSeeded({ topLine: 1 });
    view.scrollDOM.scrollTop = 50;
    expect(applyScroll()).toBe(0);
    expect(applyInitialScroll(view, { mock: { calls: [[EditorSelection.cursor(0)]] } })).toBeNull();
  });

  it('恢复的滚动尚未应用(视图还没有高度)时再写快照 → 原样写回首行与行内偏移', async () => {
    await mountSeeded({ topLine: 4, topOffset: 7 });
    const entry = snapshotFromStores().windows[0]!.editor!.viewStates![0]!;
    expect(entry).toMatchObject({ topLine: 4, topOffset: 7 });
  });

  it('旧快照(只有首行、无偏移)且首行不是第 1 行 → 该行行顶贴视口顶', async () => {
    const { view, applyScroll } = await mountSeeded({ topLine: 4 });
    expect(applyScroll()).toBeCloseTo(view.lineBlockAt(view.state.doc.line(4).from).top + view.documentPadding.top, 5);
  });

  it('文件在外部变短 → 选区与首行收进新文档范围(不越界抛错)', async () => {
    const { view, applyScroll } = await mountSeeded({ selection: { anchor: 900, head: 1000 }, topLine: 400, topOffset: 9 }, 'ab');
    expect(view.state.selection.main.anchor).toBe(2);
    expect(view.state.selection.main.head).toBe(2);
    expect(applyScroll()).toBeCloseTo(view.lineBlockAt(0).top + 9, 5);
  });

  it('快照状态只用于首次挂载:之后切走再切回按本次会话的状态', async () => {
    await hydrateEditorTabs(
      snapWith({
        openFilePaths: ['/w/a.ts'],
        activePath: '/w/a.ts',
        viewStates: [{ path: '/w/a.ts', selection: { anchor: 6, head: 6 }, topLine: 1 }],
      }),
      fsOf({ '/w/a.ts': TEXT }),
    );
    const first = mountCode('/w/a.ts', TEXT);
    first.view.dispatch({ selection: { anchor: 2 } });
    first.unmount();
    const second = mountCode('/w/a.ts', TEXT);
    expect(second.view.state.selection.main.head).toBe(2);
  });

  it('Markdown(Milkdown)滚动位置恢复为快照值', async () => {
    await hydrateEditorTabs(
      snapWith({ openFilePaths: ['/w/b.md'], activePath: '/w/b.md', viewStates: [{ path: '/w/b.md', scrollTop: 640 }] }),
      fsOf({ '/w/b.md': '# b' }),
    );
    expect(markdownScrollTopOf('/w/b.md')).toBe(640);
  });

  it('快照里有、但读盘失败未恢复的 tab 不留下视图状态', async () => {
    await hydrateEditorTabs(
      snapWith({ openFilePaths: ['/w/gone.md'], activePath: null, viewStates: [{ path: '/w/gone.md', scrollTop: 9 }] }),
      fsOf({}),
    );
    expect(markdownScrollTopOf('/w/gone.md')).toBeUndefined();
  });

  it('Markdown 模式随窗口段恢复(hydrateStores)', () => {
    hydrateStores(snapWith({ openFilePaths: [], activePath: null, mode: 'preview' }));
    expect(useEditorStore.getState().mode).toBe('preview');
  });

  it('未切换过模式的旧快照 → 模式保持默认 source', () => {
    hydrateStores(snapWith({ openFilePaths: [], activePath: null }));
    expect(useEditorStore.getState().mode).toBe('source');
  });
});

describe('恢复后的再对齐只在头几次行高变化里、且 scrollTop 仍是自己写入的值时进行(VSCode 只恢复一次)', () => {
  const LINES = Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join('\n');
  type Measure = NonNullable<Parameters<EditorView['requestMeasure']>[0]>;
  let views: EditorView[] = [];
  afterEach(() => {
    for (const v of views) v.destroy();
    views = [];
  });

  /** 只装恢复滚动处理的视图,按快照(第 50 行 + 偏移 7)还原;shift 模拟该行量出实际高度后的位移。 */
  function restoredView(before: readonly Extension[] = []) {
    const state = EditorState.create({ doc: LINES, extensions: [...before, restoredTopLineScrollHandler] });
    const view = new EditorView({ state, parent: document.body });
    views.push(view);
    const target = restoredTopLineScroll(state, 50, 7);
    const handled = view.state
      .facet(EditorView.scrollHandler)
      .some((h) => h(view, (target.value as { range: SelectionRange }).range, { x: 'nearest', y: 'start', xMargin: 5, yMargin: 5 }));
    expect(handled).toBe(true);
    const restored = view.scrollDOM.scrollTop;
    let shift = 0;
    const lineBlockAt = view.lineBlockAt.bind(view);
    vi.spyOn(view, 'lineBlockAt').mockImplementation((pos) => {
      const b = lineBlockAt(pos);
      return Object.assign(Object.create(Object.getPrototypeOf(b)), b, { top: b.top + shift });
    });
    return { view, restored, setShift: (px: number) => (shift = px) };
  }

  /** 视图报告一次行高变化(CodeMirror 量完一轮;transactions 非空 = 带事务的更新);返回「执行它排下的测量请求」的函数。 */
  function reportHeightChange(view: EditorView, transactions: readonly unknown[] = []): () => void {
    const requests: Measure[] = [];
    const spy = vi.spyOn(view, 'requestMeasure').mockImplementation((r) => void (r && requests.push(r as Measure)));
    const update = { view, state: view.state, docChanged: false, selectionSet: false, transactions, heightChanged: true };
    for (const listener of view.state.facet(EditorView.updateListener)) listener(update as never);
    spy.mockRestore();
    return () => {
      for (const r of requests) r.write?.(r.read(view), view);
    };
  }

  /** 行高变化并立即执行排下的测量请求;返回执行后的 scrollTop。 */
  function heightChanged(view: EditorView): number {
    reportHeightChange(view)();
    return view.scrollDOM.scrollTop;
  }

  it('还原后行高量出、该行微移 → 按首行 + 偏移再对齐;至多再对齐有限次', () => {
    const { view, restored, setShift } = restoredView();
    for (let i = 1; i <= 4; i++) {
      setShift(i);
      expect(heightChanged(view)).toBeCloseTo(restored + i, 5);
    }
    setShift(9);
    expect(heightChanged(view)).toBeCloseTo(restored + 4, 5);
  });

  it.each([
    ['选区跳转(⌘↓ / PageDown / 查找 / 转到行)', (v: EditorView) => v.dispatch({ selection: { anchor: v.state.doc.length }, scrollIntoView: true })],
    ['只改选区', (v: EditorView) => v.dispatch({ selection: { anchor: 3 } })],
    ['带 scrollIntoView 的事务', (v: EditorView) => v.dispatch({ scrollIntoView: true })],
    ['文档修改', (v: EditorView) => v.dispatch({ changes: { from: 0, insert: 'x' } })],
  ])('%s → 之后不再对齐', (_name, act) => {
    const { view, restored, setShift } = restoredView();
    act(view);
    view.scrollDOM.scrollTop = restored;
    setShift(3);
    expect(heightChanged(view)).toBe(restored);
  });

  it('别的滚动目标(大纲 / 转到定义 / 调试停点的 scrollIntoView 效果)交给视图处理时 → 之后不再对齐', () => {
    const { view, restored, setShift } = restoredView();
    const other = EditorView.scrollIntoView(EditorSelection.cursor(9), { y: 'center' });
    for (const h of view.state.facet(EditorView.scrollHandler)) {
      h(view, (other.value as { range: SelectionRange }).range, { x: 'nearest', y: 'center', xMargin: 5, yMargin: 5 });
    }
    setShift(3);
    expect(heightChanged(view)).toBe(restored);
  });

  it('scrollTop 被别人改过(跳转在 scroll 事件之前已排着对齐请求时)→ 写回前发现不是自己写入的值,停止且不拉回', () => {
    const { view, setShift } = restoredView();
    // 先排下对齐请求,再由别人滚动,最后才执行请求(CodeEditor 的 scroll 观察器同步读布局时会先冲刷排着的测量)
    setShift(2);
    const runQueued = reportHeightChange(view);
    view.scrollDOM.scrollTop = 4000;
    runQueued();
    expect(view.scrollDOM.scrollTop).toBe(4000);
    // 之后即使回到原值附近也不恢复对齐
    setShift(5);
    expect(heightChanged(view)).toBe(4000);
  });

  it('CodeMirror 测量轮次里的锚定补偿(无事务、带行高变化,先于 scroll 事件)→ 接受补偿后的位置,照常再对齐', () => {
    const { view, restored, setShift } = restoredView();
    // 补偿把 scrollTop 平移了 3px,之后 DOM 里上方的占位又变了,该行实际移了 10px
    view.scrollDOM.scrollTop = restored + 3;
    setShift(10);
    expect(heightChanged(view)).toBeCloseTo(restored + 10, 5);
    // 补偿引发的 scroll 事件:scrollTop 仍是自己(再对齐后)写入的值,不停止
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    setShift(12);
    expect(heightChanged(view)).toBeCloseTo(restored + 12, 5);
  });

  it('scrollTop 变了且这次更新带事务(不是 CodeMirror 自己的测量轮次)→ 停止', () => {
    const { view, restored, setShift } = restoredView();
    view.scrollDOM.scrollTop = restored + 300;
    setShift(10);
    reportHeightChange(view, [{ scrollIntoView: false }])();
    expect(view.scrollDOM.scrollTop).toBe(restored + 300);
    expect(heightChanged(view)).toBe(restored + 300);
  });

  it('用户滚动时,排在前面的 scroll 观察器同步冲刷出一轮测量 → 仍先认出用户滚动,不当成锚定补偿拉回', () => {
    // 模拟 CodeEditor 的 scroll 观察器(扩展顺序在前):同步读布局,冲刷出一轮带行高变化、无事务的测量更新
    let flush: (() => void) | null = null;
    const earlier = EditorView.domEventObservers({ scroll: () => flush?.() });
    const { view, setShift } = restoredView([earlier]);
    flush = () => void heightChanged(view);
    setShift(5);
    view.scrollDOM.scrollTop = 2345;
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    expect(view.scrollDOM.scrollTop).toBe(2345);
    flush = null;
    expect(heightChanged(view)).toBe(2345);
  });

  it('祖先带 CSS 缩放(面板进场动画 scale 0.98→1)时按布局像素算行顶:屏幕距离除以缩放,不把缩小后的距离当成文档距离', () => {
    const view = new EditorView({ state: EditorState.create({ doc: LINES }), parent: document.body });
    views.push(view);
    const scroller = view.scrollDOM;
    const line = view.contentDOM.querySelector('.cm-line')!;
    vi.spyOn(view, 'domAtPos').mockReturnValue({ node: line, offset: 0 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 600 });
    Object.defineProperty(scroller, 'offsetHeight', { configurable: true, value: 600 });
    scroller.scrollTop = 5000;
    const pad = view.documentPadding.top;
    // 该行行顶在视口顶之上 400 布局像素;缩放 s 时屏幕上的距离与滚动容器高度都乘 s
    const at = (s: number, height = 600 * s) => {
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 0, y: 100, width: 800, height }));
      vi.spyOn(line, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 0, y: 100 - 400 * s, width: 800, height: 18 * s }));
      return renderedLineTop(view, 0);
    };
    expect(at(1)).toBeCloseTo(5000 - 400 - pad, 5);
    expect(at(0.98)).toBeCloseTo(5000 - 400 - pad, 5);
    expect(at(0.997)).toBeCloseTo(5000 - 400 - pad, 5);
    // 未缩放、只是 offsetHeight 取整(差不到 1px)→ 不当成缩放
    expect(at(1, 600.4)).toBeCloseTo(5000 - 400 - pad, 5);
  });

  it('面板进场动画缩放期间(滚动容器矩形高 ≠ offsetHeight)的行高变化不占再对齐次数;动画结束后照常至多再对齐有限次', () => {
    const { view, restored, setShift } = restoredView();
    const scroller = view.scrollDOM;
    Object.defineProperty(scroller, 'offsetHeight', { configurable: true, value: 600 });
    const rect = vi.spyOn(scroller, 'getBoundingClientRect');
    rect.mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 588 }));
    // 动画每帧 CodeMirror 都量一轮(缩放变了,高度表随之微变),比次数上限多得多
    for (let i = 1; i <= 10; i++) {
      setShift(i);
      expect(heightChanged(view)).toBeCloseTo(restored + i, 5);
    }
    rect.mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 600 }));
    for (let i = 11; i <= 14; i++) {
      setShift(i);
      expect(heightChanged(view)).toBeCloseTo(restored + i, 5);
    }
    setShift(20);
    expect(heightChanged(view)).toBeCloseTo(restored + 14, 5);
  });

  it('用户滚动(scroll 事件时 scrollTop 不是自己写入的值)→ 之后不再对齐', () => {
    const { view, setShift } = restoredView();
    view.scrollDOM.scrollTop = 1234;
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    setShift(3);
    expect(heightChanged(view)).toBe(1234);
  });
});

describe('跳到未渲染区域后复查光标是否在视口内(间隙高度在跳转途中被重估时补滚;VSCode revealPosition 一次滚到位)', () => {
  type Measure = NonNullable<Parameters<EditorView['requestMeasure']>[0]>;
  const DOC = Array.from({ length: 20000 }, (_, i) => `line ${i + 1}`).join('\n');
  let views: EditorView[] = [];
  afterEach(() => {
    for (const v of views) v.destroy();
    views = [];
  });

  /**
   * 只装复查扩展的视图;接管测量请求与动画帧(jsdom 无布局),滚动容器屏幕上 y = 100、高 600(缩放 s 时乘 s)。
   * cursorTop:主光标矩形顶相对滚动容器顶的屏幕距离(高 15)。返回「跑完排着的测量与动画帧」的函数。
   */
  function jumpView(s = 1) {
    const view = new EditorView({ state: EditorState.create({ doc: DOC, extensions: [revealRecheck] }), parent: document.body });
    views.push(view);
    let requests: Measure[] = [];
    let frames: FrameRequestCallback[] = [];
    vi.spyOn(view, 'requestMeasure').mockImplementation((r) => void (r?.read && requests.push(r as Measure)));
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => (frames.push(cb), frames.length));
    Object.defineProperty(view.scrollDOM, 'offsetHeight', { configurable: true, value: 600 });
    vi.spyOn(view.scrollDOM, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 0, y: 100, width: 800, height: 600 * s }));
    let cursorTop = 0;
    vi.spyOn(view, 'coordsAtPos').mockImplementation(() => ({ top: 100 + cursorTop, bottom: 100 + cursorTop + 15 * s, left: 0, right: 0 }));
    view.scrollDOM.scrollTop = 1000;
    const flush = () => {
      for (let i = 0; i < 4 && (requests.length || frames.length); i++) {
        const [rs, fs] = [requests, frames];
        [requests, frames] = [[], []];
        for (const r of rs) r.write?.(r.read(view), view);
        for (const f of fs) f(0);
      }
    };
    return { view, flush, setCursorTop: (px: number) => (cursorTop = px), pending: () => requests.length + frames.length };
  }

  const toEnd = (v: EditorView) => v.dispatch({ selection: { anchor: v.state.doc.length }, scrollIntoView: true });

  it('⌘↓ 跳到文件末尾,CodeMirror 滚完后末行仍在视口下沿之外 → 下一帧补滚到最近一边(留 5px 边距)', () => {
    const { view, flush, setCursorTop } = jumpView();
    toEnd(view);
    setCursorTop(590); // 底 605,超出视口(600)5px,再加 5px 边距
    flush();
    expect(view.scrollDOM.scrollTop).toBe(1010);
  });

  it('跳完已在视口内 → 不动滚动;光标在视口上沿之外 → 往上补滚', () => {
    const inView = jumpView();
    toEnd(inView.view);
    inView.setCursorTop(300);
    inView.flush();
    expect(inView.view.scrollDOM.scrollTop).toBe(1000);

    const above = jumpView();
    above.view.dispatch({ selection: { anchor: above.view.state.doc.length - 3 }, scrollIntoView: true });
    above.setCursorTop(-20);
    above.flush();
    expect(above.view.scrollDOM.scrollTop).toBe(975);
  });

  it('面板进场动画缩放中(屏幕上缩小到 s)→ 屏幕上的超出量除以 s 换成 scrollTop 的布局像素', () => {
    const { view, flush, setCursorTop } = jumpView(0.98);
    toEnd(view);
    // 视口屏幕高 588;光标底 = 592.8 + 14.7,超出(588 − 5 边距)24.5 屏幕像素 = 25 布局像素
    setCursorTop(592.8);
    flush();
    expect(view.scrollDOM.scrollTop).toBeCloseTo(1025, 5);
  });

  it('复查前光标又动了(用户已在别处操作)→ 不补滚', () => {
    const { view, flush, setCursorTop } = jumpView();
    toEnd(view);
    view.dispatch({ selection: { anchor: 5 } });
    setCursorTop(590);
    flush();
    expect(view.scrollDOM.scrollTop).toBe(1000);
  });

  it.each(['wheel', 'pointerdown', 'touchstart'])('跳转后复查前用户自己滚动(%s)→ 不补滚,不把用户拉回;下一次跳转照常复查', (type) => {
    const { view, flush, setCursorTop } = jumpView();
    toEnd(view);
    view.scrollDOM.dispatchEvent(new Event(type, { bubbles: true }));
    setCursorTop(590);
    flush();
    expect(view.scrollDOM.scrollTop).toBe(1000);

    view.dispatch({ selection: { anchor: 0 }, scrollIntoView: true });
    setCursorTop(-20);
    flush();
    expect(view.scrollDOM.scrollTop).toBe(975);
  });

  it('目标在已渲染的范围内(打字、近处移动:行高都已量过)→ 不复查', () => {
    const { view, pending } = jumpView();
    view.dispatch({ selection: { anchor: 3 }, scrollIntoView: true });
    view.dispatch({ changes: { from: 3, insert: 'x' }, scrollIntoView: true });
    expect(pending()).toBe(0);
  });
});

describe('落盘时机', () => {
  afterEach(() => vi.useRealTimers());

  it('切换 Markdown 模式 → 调度持久化写', async () => {
    const api: ExplorerPersistApi = {
      read: vi.fn(async () => ({ ok: true as const, data: null })),
      write: vi.fn(async () => ({ ok: true as const, data: undefined })),
    };
    await initExplorerPersistence(api);
    vi.useFakeTimers();
    useEditorStore.getState().setMode('edit');
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.write).toHaveBeenCalledTimes(1);
    const snap = (api.write as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ExplorerSnapshot;
    expect(snap.windows[0]!.editor!.mode).toBe('edit');
  });

  it('关窗 / 退出的立即落盘带上最新光标(光标移动本身不调度写)', async () => {
    useEditorStore.setState({ tabs: [createTab('/w/a.ts', TEXT)], activeTabId: '/w/a.ts' });
    const api: ExplorerPersistApi = {
      read: vi.fn(async () => ({ ok: true as const, data: null })),
      write: vi.fn(async () => ({ ok: true as const, data: undefined })),
    };
    await initExplorerPersistence(api);
    const { view } = mountCode('/w/a.ts', TEXT);
    await flushExplorerPersistence();
    view.dispatch({ selection: { anchor: 9 } });
    await flushExplorerPersistence();
    const calls = (api.write as ReturnType<typeof vi.fn>).mock.calls;
    const last = calls[calls.length - 1]![0] as ExplorerSnapshot;
    expect(last.windows[0]!.editor!.viewStates).toEqual([
      { path: '/w/a.ts', selection: { anchor: 9, head: 9 }, topLine: 1 },
    ]);
  });
});

describe('图片预览:缩放比例与滚动位置按 tab 保留', () => {
  beforeEach(() => {
    useEditorStore.setState({
      tabs: [createTab('/w/a.png', ''), createTab('/w/b.png', '')],
      activeTabId: '/w/a.png',
    });
  });

  it('放大并滚动后切走再切回 → 比例与滚动位置保留', async () => {
    const first = await mountImage('/w/a.png');
    fireEvent.click(first.img, { button: 0 }); // 50% → 60%
    expect(zoomLabel()).toContain('60%');
    first.viewer.scrollLeft = 40;
    first.viewer.scrollTop = 70;
    fireEvent.scroll(first.viewer);
    first.unmount();

    const second = await mountImage('/w/a.png');
    expect(zoomLabel()).toContain('60%');
    expect(second.img.style.width).toBe('384px');
    expect(second.viewer.scrollLeft).toBe(40);
    expect(second.viewer.scrollTop).toBe(70);
  });

  it('各图片 tab 互不影响', async () => {
    const a = await mountImage('/w/a.png');
    fireEvent.click(a.img, { button: 0 });
    a.unmount();
    await mountImage('/w/b.png');
    expect(zoomLabel()).not.toContain('60%');
  });

  it('缩放状态写进快照,重启恢复后首次打开即为该比例', async () => {
    const a = await mountImage('/w/a.png');
    fireEvent.click(a.img, { button: 0 });
    a.unmount();
    const snap = snapshotFromStores();
    const entry = snap.windows[0]!.editor!.viewStates!.find((v) => v.path === '/w/a.png');
    expect(entry?.image?.scale).toBeCloseTo(0.6);

    clearEditorViewStates();
    useEditorStore.setState({ tabs: [], activeTabId: null });
    await hydrateEditorTabs(snap, fsOf({ '/w/a.png': '', '/w/b.png': '' }));
    await mountImage('/w/a.png');
    expect(zoomLabel()).toContain('60%');
  });
});
