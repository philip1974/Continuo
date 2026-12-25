// @vitest-environment jsdom
// 编辑器视图状态按「编辑器组 + 文件」保存(VSCode EditorMemento),含折叠区域。见同目录 README.md。
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { foldedRanges, foldEffect } from '@codemirror/language';
import { undoDepth } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { createTab, liveEditorViewOf, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import {
  clearEditorViewStates,
  handOverEditorViewState,
  hasCodeEditorViewState,
  imageViewStateOf,
  markdownScrollTopOf,
  persistedEditorViewStateOf,
  saveImageViewState,
  saveMarkdownModeAnchor,
  saveMarkdownScrollTop,
  seedPersistedEditorViewState,
  takeMarkdownAnchor,
} from '../../panels/Editor/editor-view-state-cache';
import {
  hydrateEditorTabs,
  snapshotFromStores,
  type EditorSessionFsApi,
  type ExplorerSnapshot,
} from '../../lib/persist/explorer-persist';
import {
  EDITOR_VIEW_FOLDS_MAX,
  ExplorerSchemaV3,
  ExplorerWritableSnapshotSchema,
} from '../../../electron/shared/explorer-persistence-schema';

const A = '/w/long.ts';
const G1 = 'editor';
const G2 = 'editor:2';
const LONG = Array.from({ length: 300 }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n') + '\n';
const BAD = '/w/bad.js';
const BAD_JS = 'function alpha() {\n  const a = 1;\n  return a;\n}\n\nfunction beta() {\n  return 2;\n}\n';

type EditorSession = NonNullable<ExplorerSnapshot['windows'][number]['editor']>;

function snapWith(editor: EditorSession): ExplorerSnapshot {
  return {
    version: 3,
    workspace: { recentRoots: [] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    windows: [
      {
        windowSeq: 0,
        workspace: { root: null },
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

/** 在组 groupId 里挂载 tabId 的 CodeEditor。 */
function mountIn(groupId: string, tabId: string, value: string) {
  const r = render(
    <EditorGroupIdContext.Provider value={groupId}>
      <CodeEditor key={tabId} tabId={tabId} value={value} fileName={tabId} onChange={() => {}} />
    </EditorGroupIdContext.Provider>,
  );
  const view = useEditorStore.getState().viewRefs.get(tabId) as EditorView; // 刚挂载的即最近登记的
  expect(view).toBeTruthy();
  expect(liveEditorViewOf(tabId, groupId)).toBe(view);
  return { ...r, view };
}

/** 同一文件在两个组(左 G1、右 G2)。 */
function twoGroupsWith(tabId: string, value: string): void {
  useEditorStore.setState({
    tabs: [createTab(tabId, value)],
    activeTabId: tabId,
    groups: [
      { id: G1, tabIds: [tabId], activeTabId: tabId },
      { id: G2, tabIds: [tabId], activeTabId: tabId },
    ],
    activeGroupId: G2,
  });
}

const lineFrom = (view: EditorView, n: number): number => view.state.doc.line(n).from;
const cursorLine = (view: EditorView): number => view.state.doc.lineAt(view.state.selection.main.head).number;
const viewStatesOf = (snap: ExplorerSnapshot) => snap.windows[0]!.editor!.viewStates;

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  clearEditorViewStates();
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: G1, tabIds: [], activeTabId: null }],
    activeGroupId: G1,
    mode: 'source',
    viewRefs: new Map(),
  });
});
afterEach(() => cleanup());

describe('同一文件在两个编辑器组:视图状态按组分别保存', () => {
  it('写快照:每个组各一条,各取该组自己的视图(不是最后登记的那个)', () => {
    twoGroupsWith(A, LONG);
    const left = mountIn(G1, A, LONG);
    const right = mountIn(G2, A, LONG);
    left.view.dispatch({ selection: { anchor: lineFrom(left.view, 300) } });
    right.view.dispatch({ selection: { anchor: lineFrom(right.view, 10) } });

    const states = viewStatesOf(snapshotFromStores())!;
    expect(states.map((v) => [v.group, v.path, v.selection?.head])).toEqual([
      [G1, A, lineFrom(left.view, 300)],
      [G2, A, lineFrom(right.view, 10)],
    ]);
    expect(ExplorerWritableSnapshotSchema.safeParse(snapshotFromStores()).success).toBe(true);
  });

  it('只有一个组:条目不带 group(旧形态不变)', () => {
    useEditorStore.setState({ tabs: [createTab(A, LONG)], activeTabId: A });
    const { view } = mountIn(G1, A, LONG);
    view.dispatch({ selection: { anchor: 5 } });
    expect(viewStatesOf(snapshotFromStores())).toEqual([{ path: A, selection: { anchor: 5, head: 5 }, topLine: 1 }]);
  });

  it('恢复:每个组按自己的条目恢复光标;不做操作再写快照与上次一致(连续重启不退化)', async () => {
    const left = LONG.indexOf('const line300 ');
    const right = LONG.indexOf('const line10 ');
    const saved = snapWith({
      openFilePaths: [A],
      activePath: A,
      groups: [
        { id: G1, openFilePaths: [A], activePath: A },
        { id: G2, openFilePaths: [A], activePath: A },
      ],
      activeGroup: G2,
      viewStates: [
        { path: A, group: G1, selection: { anchor: left, head: left }, topLine: 290 },
        { path: A, group: G2, selection: { anchor: right, head: right }, topLine: 1 },
      ],
    });
    await hydrateEditorTabs(saved, fsOf({ [A]: LONG }));
    expect(useEditorStore.getState().groups.map((g) => g.id)).toEqual([G1, G2]);
    // 挂载顺序与登记顺序无关:右组先挂
    const r = mountIn(G2, A, LONG);
    const l = mountIn(G1, A, LONG);
    expect(l.view.state.selection.main.head).toBe(left);
    expect(r.view.state.selection.main.head).toBe(right);
    expect(viewStatesOf(snapshotFromStores())).toEqual(saved.windows[0]!.editor!.viewStates);
  });

  // 收敛后全量 e2e 查出(tests/e2e/editor-view-state-groups-restart.spec.ts):真实启动时第二组的面板先挂载(ensureGroup 建出空组),
  // 读盘在后 —— 回填给该组的条目此前被「该组没开这个 tab」清掉,该组光标回到第 1 行
  it('恢复:读盘期间第二组的面板已挂载(组已建出、还是空的)→ 该组仍按自己的条目恢复光标', async () => {
    const left = LONG.indexOf('const line300 ');
    const right = LONG.indexOf('const line10 ');
    const saved = snapWith({
      openFilePaths: [A],
      activePath: A,
      groups: [
        { id: G1, openFilePaths: [A], activePath: A },
        { id: G2, openFilePaths: [A], activePath: A },
      ],
      activeGroup: G2,
      viewStates: [
        { path: A, group: G1, selection: { anchor: left, head: left }, topLine: 290 },
        { path: A, group: G2, selection: { anchor: right, head: right }, topLine: 1 },
      ],
    });
    useEditorStore.getState().ensureGroup(G2);
    await hydrateEditorTabs(saved, fsOf({ [A]: LONG }));
    const r = mountIn(G2, A, LONG);
    const l = mountIn(G1, A, LONG);
    expect(l.view.state.selection.main.head).toBe(left);
    expect(r.view.state.selection.main.head).toBe(right);
  });

  it('旧数据(条目无 group)+ 多个组:各组都用这一条', async () => {
    await hydrateEditorTabs(
      snapWith({
        openFilePaths: [A],
        activePath: A,
        groups: [
          { id: G1, openFilePaths: [A], activePath: A },
          { id: G2, openFilePaths: [A], activePath: A },
        ],
        activeGroup: G1,
        viewStates: [{ path: A, selection: { anchor: 40, head: 40 }, topLine: 1 }],
      }),
      fsOf({ [A]: LONG }),
    );
    const l = mountIn(G1, A, LONG);
    const r = mountIn(G2, A, LONG);
    expect(l.view.state.selection.main.head).toBe(40);
    expect(r.view.state.selection.main.head).toBe(40);
  });

  it('会话内:一个组切走再切回取回本组的状态,不被另一组覆盖', () => {
    twoGroupsWith(A, LONG);
    const l1 = mountIn(G1, A, LONG);
    l1.view.dispatch({ selection: { anchor: lineFrom(l1.view, 200) } });
    l1.unmount();
    const r1 = mountIn(G2, A, LONG);
    r1.view.dispatch({ selection: { anchor: lineFrom(r1.view, 20) } });
    r1.unmount();
    expect(cursorLine(mountIn(G1, A, LONG).view)).toBe(200);
    expect(cursorLine(mountIn(G2, A, LONG).view)).toBe(20);
  });

  it('关闭一个组 → 该组的视图状态丢弃', () => {
    twoGroupsWith(A, LONG);
    const r = mountIn(G2, A, LONG);
    r.view.dispatch({ selection: { anchor: 7 } });
    r.unmount();
    expect(hasCodeEditorViewState(A, G2)).toBe(true);
    useEditorStore.getState().removeGroup(G2, 'dirty');
    expect(useEditorStore.getState().groups.map((g) => g.id)).toEqual([G1]);
    expect(hasCodeEditorViewState(A, G2)).toBe(false);
  });

  // 第 341 轮:关 tab 时只要文件在任一组还开着就不清本组的状态 —— 之后把它从别的组移回本组,先显示转交来的位置,下一帧被本组旧锚点
  // 拉回关闭前的位置(复现 A:组 2 滚到 4000 移回 → 1500;复现 B:组 2 停在 0 移回 → 1500)
  describe('在一个组关掉 tab(文件仍开在别的组)→ 丢弃本组的视图状态;再从别的组移回显示被移动编辑器的位置', () => {
    const M = '/w/readme.md';
    const T = '/w/t.txt';
    function openInBoth(): void {
      useEditorStore.setState({
        tabs: [createTab(T, 'x'), createTab(M, '# a\n'), createTab(A, LONG)],
        activeTabId: T,
        groups: [
          { id: G1, tabIds: [T, M, A], activeTabId: T },
          { id: G2, tabIds: [M, A], activeTabId: M },
        ],
        activeGroupId: G1,
        mode: 'edit',
      });
      // 组 1 的 README 卸载时记下的(复现:滚到 1500 后切到 t.txt)
      saveMarkdownScrollTop(M, 1500, G1);
      saveMarkdownModeAnchor(M, { mode: 'edit', topLine: 80, topOffset: 6 }, G1);
    }

    it.each([
      ['复现 A:组 2 滚到 4000', 4000],
      ['复现 B:组 2 停在顶部', 0],
    ])('%s → 关掉组 1 的 README 再从组 2 移回组 1,组 1 取组 2 的位置、无旧锚点', (_name, g2Top) => {
      openInBoth();
      useEditorStore.getState().closeTab(M, G1);
      expect(takeMarkdownAnchor(M, G1)).toBeUndefined();
      expect(persistedEditorViewStateOf(M, undefined, G1)).toBeUndefined();
      saveMarkdownScrollTop(M, g2Top, G2);
      useEditorStore.getState().moveTab(M, G2, G1);
      expect(markdownScrollTopOf(M, G1)).toBe(g2Top);
      expect(takeMarkdownAnchor(M, G1)).toBeUndefined();
    });

    it('代码编辑器同理:在组 1 关掉后组 1 的光标 / 撤销状态丢弃,组 2 的保留', () => {
      openInBoth();
      const l = mountIn(G1, A, LONG);
      l.view.dispatch({ selection: { anchor: lineFrom(l.view, 200) } });
      l.unmount();
      const r = mountIn(G2, A, LONG);
      r.view.dispatch({ selection: { anchor: lineFrom(r.view, 20) } });
      r.unmount();
      useEditorStore.getState().closeTab(A, G1);
      expect(hasCodeEditorViewState(A, G1)).toBe(false);
      expect(hasCodeEditorViewState(A, G2)).toBe(true);
    });

    it('会话恢复时为尚未建出的组回填的状态不因 tab 增删被丢弃', () => {
      openInBoth();
      seedPersistedEditorViewState(M, { scrollTop: 321 }, 'editor:3');
      useEditorStore.getState().closeTab(T, G1);
      expect(markdownScrollTopOf(M, 'editor:3')).toBe(321);
    });
  });
});

// 第 232 轮:图片 tab 拆分 / 移到别的组后缩放与滚动丢失(只有 CodeMirror 状态转交 / 回退)。VSCode 拆分 / 移动带视图状态
//(fillActiveEditorViewState → ImagePreviewEditor 按 options.viewState 恢复)。
describe('图片预览的缩放与滚动:与代码编辑器同口径转交 / 回退', () => {
  const P = '/w/pic.png';
  const zoomed = { scale: 3, scrollLeft: 100, scrollTop: 80 } as const;

  it('移到别的组(handOverEditorViewState):目标组接过源组的状态,源组不再留', () => {
    saveImageViewState(P, zoomed, G1);
    handOverEditorViewState(P, G1, G2, undefined);
    expect(imageViewStateOf(P, G2)).toEqual(zoomed);
    // 源组自己的条目已移走(会话快照按组只写本组的)
    expect(persistedEditorViewStateOf(P, undefined, G1)).toBeUndefined();
    expect(persistedEditorViewStateOf(P, undefined, G2)).toEqual({ image: zoomed });
  });

  // 第 340 轮:Markdown 编辑 / 预览 tab 移到别的组再移回,源组留下的旧锚点把视口守回第一次移走前的位置
  it('Markdown:移到别的组 → 缓存着的锚点随像素滚动一并交给目标组,源组不留', () => {
    const M = '/w/readme.md';
    const anchor = { mode: 'edit', topLine: 80, topOffset: 6, cursorLine: 81 } as const;
    saveMarkdownScrollTop(M, 1500, G1);
    saveMarkdownModeAnchor(M, anchor, G1);
    handOverEditorViewState(M, G1, G2, undefined);
    expect(markdownScrollTopOf(M, G2)).toBe(1500);
    expect(takeMarkdownAnchor(M, G1)).toBeUndefined();
    expect(takeMarkdownAnchor(M, G2)).toEqual(anchor);
  });

  // 第 341 轮:目标组残留旧锚点(源组 Milkdown 挂着、锚点已在挂载时取走,没有可转交的)→ 像素按转交值恢复后又被旧锚点守回旧位置
  it('移到别的组:目标组名下原有的锚点 / 滚动 / 光标一律被源编辑器的状态替换,源组没有的不留目标组旧值', () => {
    const M = '/w/readme.md';
    saveMarkdownScrollTop(M, 1500, G1);
    saveMarkdownModeAnchor(M, { mode: 'edit', topLine: 80, topOffset: 6 }, G1);
    saveImageViewState(M, zoomed, G1);
    saveMarkdownScrollTop(M, 4000, G2); // 组 2 的 Milkdown 挂着:只有滚动时记下的像素,没有锚点
    handOverEditorViewState(M, G2, G1, undefined);
    expect(markdownScrollTopOf(M, G1)).toBe(4000);
    expect(takeMarkdownAnchor(M, G1)).toBeUndefined();
    expect(persistedEditorViewStateOf(M, undefined, G1)).toEqual({ scrollTop: 4000 });
  });

  it('拆分(新组本会话无状态):回退到别的组最近的状态;本组有自己的状态时用本组的', () => {
    saveImageViewState(P, zoomed, G1);
    expect(imageViewStateOf(P, G2)).toEqual(zoomed);
    const own = { scale: 0.5, scrollLeft: 0, scrollTop: 0 } as const;
    saveImageViewState(P, own, G2);
    expect(imageViewStateOf(P, G2)).toEqual(own);
    expect(imageViewStateOf(P, G1)).toEqual(zoomed);
  });

  it('别的组本会话的状态优先于上次会话不分组的回退值', () => {
    seedPersistedEditorViewState(P, { image: { scale: 2, scrollLeft: 1, scrollTop: 1 } });
    saveImageViewState(P, zoomed, G1);
    expect(imageViewStateOf(P, G2)).toEqual(zoomed);
  });
});

// 第 234 轮:拆分新组取「别的组最近」的状态,而不是被拆分的源组的(组 2 比组 1 后写 → 从组 1 拆出的组 3 拿到组 2 的旧缩放 / 光标)。
// VSCode splitEditor → copyEditor → fillActiveEditorViewState(源组):新组带源组当前编辑器的视图状态。
describe('拆分:新组的视图状态取自被拆分的源组', () => {
  const P = '/w/pic.png';
  const G3 = 'editor:3';
  const at400 = { scale: 4, scrollLeft: 10, scrollTop: 20 } as const;
  const at200 = { scale: 2, scrollLeft: 0, scrollTop: 0 } as const;

  function twoGroupsWithImage(): void {
    useEditorStore.setState({
      tabs: [createTab(P, '')],
      activeTabId: P,
      groups: [
        { id: G1, tabIds: [P], activeTabId: P },
        { id: G2, tabIds: [P], activeTabId: P },
      ],
      activeGroupId: G1,
    });
  }

  it('图片:组 2 比组 1 后写入,从组 1 拆出的组 3 取组 1 的缩放', () => {
    twoGroupsWithImage();
    saveImageViewState(P, at400, G1);
    saveImageViewState(P, at200, G2);
    expect(useEditorStore.getState().splitGroup(G1, G3, P)).toBe(true);
    expect(imageViewStateOf(P, G3)).toEqual(at400);
    expect(imageViewStateOf(P, G1)).toEqual(at400);
  });

  it('图片:源组未缩放过(适应)而别的组缩放过 → 新组为适应,不取别的组的', () => {
    twoGroupsWithImage();
    saveImageViewState(P, at200, G2);
    useEditorStore.getState().splitGroup(G1, G3, P);
    expect(imageViewStateOf(P, G3)?.scale).toBe('fit');
  });

  it('代码编辑器:从挂着的组 1 拆出 → 新组光标在组 1 的位置(不是别的组后存的),不带撤销历史', () => {
    twoGroupsWith(A, LONG);
    const left = mountIn(G1, A, LONG);
    left.view.dispatch({ selection: { anchor: lineFrom(left.view, 250) } });
    left.view.dispatch({ changes: { from: 0, insert: '// x\n' } });
    const edited = left.view.state.doc.toString();
    const right = mountIn(G2, A, LONG);
    right.view.dispatch({ selection: { anchor: lineFrom(right.view, 20) } });
    right.unmount();
    useEditorStore.getState().splitGroup(G1, G3, A);
    const third = mountIn(G3, A, edited);
    expect(cursorLine(third.view)).toBe(cursorLine(left.view));
    expect(undoDepth(third.view.state)).toBe(0);
    expect(undoDepth(left.view.state)).toBeGreaterThan(0);
  });
});

describe('视口跟随:未布局的视图按要恢复的位置写快照', () => {
  it('带初始滚动创建、尚未布局(scrollDOM 高 0)→ 快照记初始滚动的首行,不记成文件顶部', async () => {
    await hydrateEditorTabs(
      snapWith({
        openFilePaths: [A],
        activePath: A,
        viewStates: [{ path: A, selection: { anchor: 4000, head: 4000 }, topLine: 190 }],
      }),
      fsOf({ [A]: LONG }),
    );
    const { view } = mountIn(G1, A, LONG);
    expect(view.scrollDOM.clientHeight).toBe(0); // jsdom 无布局 = 隐藏的面板
    expect(viewStatesOf(snapshotFromStores())![0]!.topLine).toBe(190);
  });

  it('已布局时滚动过、随后被隐藏 → 记隐藏前的位置', () => {
    useEditorStore.setState({ tabs: [createTab(A, LONG)], activeTabId: A });
    const { view } = mountIn(G1, A, LONG);
    const height = vi.spyOn(view.scrollDOM, 'clientHeight', 'get').mockReturnValue(400);
    view.scrollDOM.scrollTop = view.documentPadding.top + view.defaultLineHeight * 120;
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    const visibleTop = viewStatesOf(snapshotFromStores())![0]!.topLine!;
    expect(visibleTop).toBeGreaterThan(100);
    height.mockReturnValue(0);
    view.scrollDOM.scrollTop = 0; // display:none 时读作 0
    expect(viewStatesOf(snapshotFromStores())![0]!.topLine).toBe(visibleTop);
  });

  it('顶部可见行扣掉内容区上内边距(部分可见的那一行即首行)', () => {
    useEditorStore.setState({ tabs: [createTab(A, LONG)], activeTabId: A });
    const { view } = mountIn(G1, A, LONG);
    vi.spyOn(view.scrollDOM, 'clientHeight', 'get').mockReturnValue(400);
    const lh = view.defaultLineHeight;
    // 第 10 行底边在 padding + 10 * lh;滚到只剩它最下面 4px 可见:首行仍是第 10 行
    view.scrollDOM.scrollTop = view.documentPadding.top + 10 * lh - 4;
    expect(viewStatesOf(snapshotFromStores())![0]!.topLine).toBe(10);
  });
});

describe('折叠区域跨重启', () => {
  function foldsOf(view: EditorView): Array<{ from: number; to: number }> {
    const out: Array<{ from: number; to: number }> = [];
    foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => {
      out.push({ from, to });
    });
    return out;
  }

  it('写快照带上折叠区域;恢复时折叠回去', async () => {
    useEditorStore.setState({ tabs: [createTab(BAD, BAD_JS)], activeTabId: BAD });
    const first = mountIn(G1, BAD, BAD_JS);
    const range = { from: BAD_JS.indexOf('{') + 1, to: BAD_JS.indexOf('}') };
    first.view.dispatch({ effects: foldEffect.of(range) });
    const snap = snapshotFromStores();
    expect(viewStatesOf(snap)![0]!.folds).toEqual([range]);
    expect(ExplorerWritableSnapshotSchema.safeParse(snap).success).toBe(true);

    cleanup();
    clearEditorViewStates();
    useEditorStore.setState({ tabs: [], activeTabId: null });
    await hydrateEditorTabs(snap, fsOf({ [BAD]: BAD_JS }));
    expect(foldsOf(mountIn(G1, BAD, BAD_JS).view)).toEqual([range]);
  });

  it('区间越界 / 该处已不可折叠(文件在外部改过)→ 丢弃该项,不抛', async () => {
    const changed = '// header\n' + BAD_JS;
    const stale = { from: BAD_JS.indexOf('{') + 1, to: BAD_JS.indexOf('}') }; // 偏移已错位
    const valid = { from: changed.indexOf('{') + 1, to: changed.indexOf('}') };
    await hydrateEditorTabs(
      snapWith({
        openFilePaths: [BAD],
        activePath: BAD,
        viewStates: [
          { path: BAD, selection: { anchor: 0, head: 0 }, topLine: 1, folds: [stale, { from: 5, to: 99_999 }, valid] },
        ],
      }),
      fsOf({ [BAD]: changed }),
    );
    expect(foldsOf(mountIn(G1, BAD, changed).view)).toEqual([valid]);
  });

  it('schema:folds 超上限 / 畸形、group 不是组 id → 读写都拒', () => {
    const both = [ExplorerWritableSnapshotSchema, ExplorerSchemaV3] as const;
    const fold = { from: 1, to: 2 };
    const ok = snapWith({ openFilePaths: [], activePath: null, viewStates: [{ path: A, group: G2, folds: [fold] }] });
    for (const s of both) expect(s.safeParse(ok).success).toBe(true);
    for (const bad of [
      { path: A, folds: Array.from({ length: EDITOR_VIEW_FOLDS_MAX + 1 }, () => fold) },
      { path: A, folds: [{ from: -1, to: 2 }] },
      { path: A, folds: [{ from: 1, to: 2, x: 1 }] },
      { path: A, group: 'terminal' },
    ]) {
      const snap = snapWith({ openFilePaths: [], activePath: null, viewStates: [bad as never] });
      for (const s of both) expect(s.safeParse(snap).success).toBe(false);
    }
  });
});
