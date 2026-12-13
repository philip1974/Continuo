// @vitest-environment jsdom
// BDD: markdown-outline 第 3 / 4 条 —— Milkdown(编辑 / 预览)视图的大纲句柄:按标题序号读当前节 / 定位 / 快照恢复;句柄登记。见同目录 README。
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ activateWindow: vi.fn() }));
vi.mock('@/shell/dock/main-window-focus', () => ({ activateWindow: h.activateWindow }));

import { EditorState, type StateEffectType } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeFolding, foldEffect, foldedRanges } from '@codemirror/language';
import { revealSymbolSection } from '@/panels/Editor/codemirror-symbol-reveal';

import {
  __resetMarkdownOutlineForTest,
  createPmOutlineHandle,
  headingPositions,
  markdownOutlineHandleOf,
  onMarkdownOutlineHandlesChange,
  registerMarkdownOutline,
  type PmOutlineView,
} from '@/panels/Editor/markdown-outline-registry';

interface FakeNode {
  readonly type: { readonly name: string };
  readonly isTextblock: boolean;
  readonly pos: number;
  readonly children?: readonly FakeNode[];
}

const block = (name: string, pos: number, children?: FakeNode[]): FakeNode => ({
  type: { name },
  isTextblock: name === 'heading' || name === 'paragraph',
  pos,
  ...(children ? { children } : {}),
});

// 文档:h(0) p(10) blockquote(20)[h(21)] p(40) h(50)
const NODES = [block('heading', 0), block('paragraph', 10), block('blockquote', 20, [block('heading', 21)]), block('paragraph', 40), block('heading', 50)];

function fakeDoc(nodes: readonly FakeNode[]) {
  const walk = (list: readonly FakeNode[], f: (n: FakeNode, pos: number) => boolean | void): void => {
    for (const n of list) if (f(n, n.pos) !== false && n.children) walk(n.children, f);
  };
  return {
    type: { name: 'doc' },
    isTextblock: false,
    descendants: (f: (n: FakeNode, pos: number) => boolean | void) => walk(nodes, f),
    resolve: (pos: number) => ({ pos }),
  };
}

function setup(opts: { readonly head?: number; readonly tops?: Record<number, number> } = {}) {
  const scroller = document.createElement('div');
  scroller.getBoundingClientRect = () => ({ top: 100, bottom: 300, height: 200, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => ({}) });
  const dom = document.createElement('div');
  scroller.appendChild(dom);
  document.body.appendChild(scroller);
  const els = new Map<number, HTMLElement>();
  for (const [pos, top] of Object.entries(opts.tops ?? { 0: 110, 21: 250, 50: 600 })) {
    const el = document.createElement('h2');
    el.getBoundingClientRect = () => ({ top, bottom: top + 20, height: 20, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => ({}) });
    els.set(Number(pos), el);
  }
  const Selection: {
    near(r: { pos: number }): { head: number; anchor?: number; constructor: unknown };
    between(a: { pos: number }, b: { pos: number }): { head: number; anchor?: number; constructor: unknown };
  } = {
    near: (r) => ({ head: r.pos, constructor: Selection }),
    between: (a, b) => ({ anchor: a.pos, head: b.pos, constructor: Selection }),
  };
  const state = { doc: fakeDoc(NODES), selection: { head: opts.head ?? 0, constructor: Selection } as { head: number; constructor: typeof Selection } };
  const view = {
    get state() {
      return {
        doc: state.doc,
        selection: state.selection,
        get tr() {
          const tr = {
            sel: null as unknown,
            meta: {} as Record<string, unknown>,
            setSelection(s: unknown) {
              tr.sel = s;
              return tr;
            },
            setMeta(k: string, v: unknown) {
              tr.meta[k] = v;
              return tr;
            },
          };
          return tr;
        },
      };
    },
    editable: true,
    dom,
    dispatch: vi.fn((tr: { sel: typeof state.selection; meta: Record<string, unknown> }) => {
      state.selection = tr.sel;
    }),
    focus: vi.fn(),
    nodeDOM: (pos: number) => els.get(pos) ?? null,
  };
  return { view, scroller, state, asView: view as unknown as PmOutlineView };
}

afterEach(() => {
  document.body.innerHTML = '';
  __resetMarkdownOutlineForTest();
  h.activateWindow.mockClear();
});

describe('Milkdown 视图的大纲句柄', () => {
  it('标题位置:全文所有标题(含引用里的),文档顺序', () => {
    expect(headingPositions(fakeDoc(NODES) as never)).toEqual([0, 21, 50]);
  });

  // 第 312 轮 B1:调用方据此核对与源码标题一一对应(见 goto-symbol-quick-open / outline-view「标题对不上」)
  it('标题级别:全文所有标题的级别(文档顺序);视图已拆除 → null', () => {
    const { asView, scroller, state } = setup();
    const withLevel = (node: FakeNode, level: number) => ({ ...node, attrs: { level } });
    state.doc = fakeDoc([withLevel(block('heading', 0), 1), block('blockquote', 20, [withLevel(block('heading', 21), 3)]), withLevel(block('heading', 50), 2)]);
    const handle = createPmOutlineHandle(() => asView, () => scroller, false);
    expect(handle.headingLevels()).toEqual([1, 3, 2]);
    scroller.remove();
    expect(createPmOutlineHandle(() => asView, () => null, false).headingLevels()).toBeNull();
  });

  it('编辑:当前节 = 光标之前最后一个标题;在第一个标题之前 → -1', () => {
    const { asView, scroller, state } = setup({ head: 45 });
    const handle = createPmOutlineHandle(() => asView, () => scroller, false);
    expect(handle.currentHeading()).toBe(1);
    state.selection = { ...state.selection, head: 55 };
    expect(handle.currentHeading()).toBe(2);
    const before = setup({ head: 0, tops: {} });
    // 文首就是标题:光标在标题里 → 该节
    expect(createPmOutlineHandle(() => before.asView, () => before.scroller, false).currentHeading()).toBe(0);
  });

  it('预览:当前节 = 顶边已到视口顶部附近的最后一个标题', () => {
    const { asView, scroller } = setup({ tops: { 0: 50, 21: 120, 50: 400 } });
    expect(createPmOutlineHandle(() => asView, () => scroller, true).currentHeading()).toBe(1);
    const top = setup({ tops: { 0: 200, 21: 400, 50: 600 } });
    expect(createPmOutlineHandle(() => top.asView, () => top.scroller, true).currentHeading()).toBe(-1);
  });

  const AT_START = { select: 'start', reveal: 'center' } as const;

  it('定位:编辑模式光标落到标题开头;focus 决定是否聚焦;没有该标题 → false', () => {
    const { view, asView, scroller, state } = setup();
    const handle = createPmOutlineHandle(() => asView, () => scroller, false);
    scroller.scrollTop = 0;
    expect(handle.revealHeading(2, { focus: false, ...AT_START })).toBe(true);
    expect(state.selection.head).toBe(51);
    expect(view.dispatch.mock.calls[0]![0].meta['addToHistory']).toBe(false);
    expect(view.focus).not.toHaveBeenCalled();
    expect(handle.revealHeading(0, { focus: true, ...AT_START })).toBe(true);
    expect(view.focus).toHaveBeenCalledTimes(1);
    expect(handle.revealHeading(9, { focus: false, ...AT_START })).toBe(false);
  });

  // 第 160 轮 B4:`@` = VSCode revealRangeInCenter(看得见也居中);大纲 = NearTopIfOutsideViewport(视口内不滚,外面滚到靠上:
  // 上方留 max(5 行, 视口 20%))。视口 100–300(高 200),标题高 20。
  it('滚动方式:center 总把标题居中(视口内也居中);nearTopIfOutside 视口内不滚、视口外滚到靠上', () => {
    const { asView, scroller } = setup();
    const handle = createPmOutlineHandle(() => asView, () => scroller, false);
    scroller.scrollTop = 0;
    handle.revealHeading(1, { focus: false, select: 'start', reveal: 'center' }); // 250–270,已在视口内
    expect(scroller.scrollTop).toBe(250 - 200 + 10);
    scroller.scrollTop = 0;
    handle.revealHeading(2, { focus: false, select: 'start', reveal: 'center' }); // 600–620
    expect(scroller.scrollTop).toBe(600 - 200 + 10);

    scroller.scrollTop = 0;
    handle.revealHeading(1, { focus: false, select: 'start', reveal: 'nearTopIfOutside' });
    expect(scroller.scrollTop).toBe(0);
    handle.revealHeading(2, { focus: false, select: 'start', reveal: 'nearTopIfOutside' });
    expect(scroller.scrollTop).toBe(600 - 100 - 5 * 20); // 内容坐标 500,上方留 5 行
  });

  // 第 160 轮 B1:VSCode 选择器预览只滚动 + 高亮,不移光标
  it('select none(选择器预览):只滚动、不改选区;section(大纲双击):选中整节(到下一个同级或更高级标题之前)', () => {
    const { view, asView, scroller, state } = setup({ head: 12 });
    const handle = createPmOutlineHandle(() => asView, () => scroller, false);
    scroller.scrollTop = 0;
    expect(handle.revealHeading(2, { focus: false, select: 'none', reveal: 'center' })).toBe(true);
    expect(view.dispatch).not.toHaveBeenCalled();
    expect(scroller.scrollTop).toBe(410);
    handle.revealHeading(0, { focus: true, select: 'section', reveal: 'nearTopIfOutside' });
    expect(state.selection).toMatchObject({ anchor: 1, head: 21 });
  });

  // 第 125 轮 B 组审计:大纲在主窗、编辑器在 popout 子窗时只 view.focus(),系统焦点留在主窗,按键落进大纲。
  it('聚焦定位同时激活编辑器所在窗口(popout 子窗:经 main);不聚焦的定位不激活', () => {
    const { asView, scroller, view } = setup();
    const handle = createPmOutlineHandle(() => asView, () => scroller, false);
    handle.revealHeading(1, { focus: false, ...AT_START });
    expect(h.activateWindow).not.toHaveBeenCalled();
    handle.revealHeading(1, { focus: true, ...AT_START });
    expect(h.activateWindow).toHaveBeenCalledTimes(1);
    expect(h.activateWindow).toHaveBeenCalledWith(view.dom.ownerDocument.defaultView);
  });

  it('预览模式(只读)定位只滚动、不改选区', () => {
    const { view, asView, scroller } = setup();
    expect(createPmOutlineHandle(() => asView, () => scroller, true).revealHeading(2, { focus: false, ...AT_START })).toBe(true);
    expect(view.dispatch).not.toHaveBeenCalled();
  });

  it('快照:恢复选区与滚动;期间文档变了只恢复滚动;视图已拆除 → 不动', () => {
    const { view, asView, scroller, state } = setup({ head: 12 });
    const handle = createPmOutlineHandle(() => asView, () => scroller, false);
    scroller.scrollTop = 30;
    const restore = handle.snapshot();
    handle.revealHeading(2, { focus: false, ...AT_START });
    scroller.scrollTop = 500;
    restore();
    expect(state.selection.head).toBe(12);
    expect(scroller.scrollTop).toBe(30);

    const restore2 = handle.snapshot();
    handle.revealHeading(2, { focus: false, ...AT_START });
    state.doc = fakeDoc(NODES); // 外部同步换了文档
    view.dispatch.mockClear();
    scroller.scrollTop = 500;
    restore2();
    expect(view.dispatch).not.toHaveBeenCalled();
    expect(scroller.scrollTop).toBe(30);

    expect(createPmOutlineHandle(() => null, () => scroller, false).currentHeading()).toBeNull();
    expect(createPmOutlineHandle(() => null, () => scroller, false).revealHeading(0, { focus: true, ...AT_START })).toBe(false);
  });
});

// 第 161 轮 A1 #1:源码模式标题在折叠区里 —— 落选区前量到的是折叠占位行(在视口内)→ 不滚,随后光标进折叠区展开,标题被推出视口。
// VSCode 先 setSelection 再按实际布局 NearTopIfOutsideViewport。jsdom 无布局:按 CodeMirror 估算行高,视口高 200。
describe('源码模式(CodeMirror)大纲定位', () => {
  const SRC = ['# Title', ...Array.from({ length: 100 }, (_, i) => (i === 58 ? '## Deep' : `body ${i}`))].join('\n'); // ## Deep 在第 60 行
  // scrollIntoView 的效果类型未导出(typings 里 type 为内部字段):从一个实例上取
  const scrollType = (EditorView.scrollIntoView(0) as unknown as { readonly type: StateEffectType<unknown> }).type;

  function mountSource(): { readonly v: EditorView; readonly scrolls: number[] } {
    const scrolls: number[] = [];
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const v = new EditorView({
      state: EditorState.create({
        doc: SRC,
        extensions: [
          codeFolding(),
          EditorView.updateListener.of((u) => {
            for (const tr of u.transactions) for (const e of tr.effects) if (e.is(scrollType)) scrolls.push(tr.state.selection.main.head);
          }),
        ],
      }),
      parent,
    });
    Object.defineProperty(v.scrollDOM, 'clientHeight', { configurable: true, value: 200 });
    return { v, scrolls };
  }

  it('标题在折叠区里:展开折叠并滚到标题(按展开后的位置判断是否在视口内)', () => {
    const { v, scrolls } = mountSource();
    v.dispatch({ effects: foldEffect.of({ from: v.state.doc.line(1).to, to: v.state.doc.length }) });
    expect(foldedRanges(v.state).size).toBe(1);
    revealSymbolSection(v, 60, 101, { select: 'start', reveal: 'nearTopIfOutside' });
    expect(foldedRanges(v.state).size).toBe(0);
    expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(60);
    expect(scrolls).toEqual([v.state.doc.line(60).from]);
    v.destroy();
  });

  it('标题在视口内(无折叠):只移光标、不滚', () => {
    const { v, scrolls } = mountSource();
    revealSymbolSection(v, 3, 3, { select: 'start', reveal: 'nearTopIfOutside' });
    expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(3);
    expect(scrolls).toEqual([]);
    v.destroy();
  });
});

describe('句柄登记', () => {
  it('按「编辑器组 + tab」登记;后登记者取代先登记者;注销只注销自己;登记 / 注销都通知', () => {
    const listener = vi.fn();
    const off = onMarkdownOutlineHandlesChange(listener);
    const a = createPmOutlineHandle(() => null, () => null, false);
    const b = createPmOutlineHandle(() => null, () => null, false);
    const offA = registerMarkdownOutline('/w/a.md', 'editor', a);
    const offB = registerMarkdownOutline('/w/a.md', 'editor', b);
    expect(markdownOutlineHandleOf('/w/a.md', 'editor')).toBe(b);
    expect(markdownOutlineHandleOf('/w/a.md', 'editor-2')).toBeUndefined();
    offA();
    expect(markdownOutlineHandleOf('/w/a.md', 'editor')).toBe(b);
    offB();
    expect(markdownOutlineHandleOf('/w/a.md', 'editor')).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(3);
    off();
  });
});
