// @vitest-environment jsdom
// 换行布局变化前后视口顶部那一视觉行不动(VSCode _captureStableViewport / StableViewport.recoverViewportStart)。见同目录 README.md。
// jsdom 无布局:真实 EditorView + 打桩几何(滚动位置 / 行块 / 坐标);真实渲染下的端到端见 tests/e2e/editor-word-wrap-viewport.spec.ts。
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import { BlockType, EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureStableViewport,
  recoverStableViewport,
  stableViewport,
  stableViewportEffect,
} from '../../panels/Editor/codemirror-stable-viewport';
import {
  noteCodeEditorLayout,
  restoredCodeEditorScroll,
  snapshotCodeEditorView,
} from '../../panels/Editor/editor-view-state-cache';

const LONG = 'x '.repeat(3000);
const DOC = [...Array.from({ length: 30 }, (_, i) => `l${i + 1}`), LONG, ...Array.from({ length: 120 }, (_, i) => `a${i + 32}`)].join('\n');

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) {
    v.dom.remove();
    v.destroy();
  }
  vi.restoreAllMocks();
});

function mount(wrap: boolean): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: DOC, extensions: [stableViewport, wrap ? EditorView.lineWrapping : []] }),
  });
  views.push(view);
  return view;
}

interface Geometry {
  /** 视口顶部在文档高度坐标里的位置 */
  h: number;
  lineHeight?: number;
  /** 祖先 CSS 变换造成的屏幕纵向缩放(CodeMirror 把 ±0.5% 内当 1,scaleY 仍为 1);缺省 1 */
  screenScale?: number;
}

/**
 * 打桩:滚动容器顶 y = 100、布局高 400,scrollTop 可写,documentTop 随 scrollTop 变(= 100 − 屏幕缩放 × scrollTop)。
 */
function stubGeometry(view: EditorView, g: Geometry) {
  let scrollTop = g.h;
  const s = g.screenScale ?? 1;
  Object.defineProperty(view.scrollDOM, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (v: number) => void (scrollTop = v),
  });
  Object.defineProperty(view.scrollDOM, 'offsetHeight', { configurable: true, get: () => 400 });
  vi.spyOn(view.scrollDOM, 'getBoundingClientRect').mockReturnValue({ top: 100, left: 0, height: 400 * s } as DOMRect);
  vi.spyOn(view.contentDOM, 'getBoundingClientRect').mockImplementation(
    () => ({ top: 100 - s * scrollTop, left: 40 }) as DOMRect,
  );
  Object.defineProperty(view, 'documentTop', { configurable: true, get: () => 100 - s * scrollTop });
  Object.defineProperty(view, 'defaultLineHeight', { configurable: true, get: () => g.lineHeight ?? 20 });
  return { scrollTop: () => scrollTop };
}

/**
 * 打桩折行长行(行首 from)的字符坐标:每 100 个字符一个 20px 视觉行,第一视觉行行顶在屏幕 y = firstTop;文字矩形比行框
 * 略矮(行框内 3~17px);屏幕距离乘缩放 s。
 */
function stubWrappedCoords(view: EditorView, from: number, firstTop: number, s: number) {
  return vi.spyOn(view, 'coordsAtPos').mockImplementation((pos: number) => {
    const top = firstTop + s * (Math.floor((pos - from) / 100) * 20 + 3);
    return { top, bottom: top + s * 14, left: 0, right: 0 };
  });
}

const long = (view: EditorView) => view.state.doc.line(31);
const block = (from: number, to: number, top: number, height: number) => ({ from, to, top, height, type: BlockType.Text });

describe('记下视口顶部', () => {
  it('滚动在最顶(scrollTop 0)不记(VSCode 同)', () => {
    const view = mount(true);
    stubGeometry(view, { h: 0 });
    expect(captureStableViewport(view)).toBeNull();
  });

  it('顶部落在折行的长行中间:记该视觉行开头的位置 + 顶部相对该视觉行行顶的偏移', () => {
    const view = mount(true);
    stubGeometry(view, { h: 530 });
    const l = long(view);
    vi.spyOn(view, 'lineBlockAtHeight').mockReturnValue(block(l.from, l.to, 400, 2000) as never);
    stubWrappedCoords(view, l.from, 100 - 530 + 400, 1);
    // 行内第 6 个视觉行(400 + 6 × 20 = 520)顶部之下 10px;该视觉行从第 600 个字符开始
    expect(captureStableViewport(view)).toEqual({ pos: l.from + 600, delta: 10 });
  });

  it('祖先 CSS 缩放中(面板进场动画 scale 0.98→1):按 scrollTop 查视口顶部所在行,不按含缩放的屏幕距离', () => {
    const view = mount(true);
    // 文件深处:屏幕上「滚动容器顶 − documentTop」只有 0.997 × scrollTop,差 1500px
    const g = stubGeometry(view, { h: 500_000, screenScale: 0.997 });
    const l = long(view);
    const at = vi.spyOn(view, 'lineBlockAtHeight').mockReturnValue(block(l.from, l.to, 499_870, 2000) as never);
    stubWrappedCoords(view, l.from, 100 - 0.997 * (g.scrollTop() - 499_870), 0.997);
    expect(captureStableViewport(view)).toEqual({ pos: l.from + 600, delta: 10 });
    expect(at).toHaveBeenCalledWith(500_000);
  });

  it('顶部是不折行的行:记行首 + 偏移(不取坐标)', () => {
    const view = mount(false);
    stubGeometry(view, { h: 530 });
    const l = long(view);
    vi.spyOn(view, 'lineBlockAtHeight').mockReturnValue(block(l.from, l.to, 520, 20) as never);
    const coords = vi.spyOn(view, 'coordsAtPos');
    expect(captureStableViewport(view)).toEqual({ pos: l.from, delta: 10 });
    expect(coords).not.toHaveBeenCalled();
  });
});

describe('恢复视口顶部', () => {
  it('关换行后:该逻辑行行顶 + 原偏移对齐视口顶部(不是保持原 scrollTop)', () => {
    const view = mount(false);
    const g = stubGeometry(view, { h: 9000 }); // 关换行后 scrollTop 不变(CodeMirror 的锚点行为)
    const l = long(view);
    vi.spyOn(view, 'lineBlockAt').mockReturnValue(block(l.from, l.to, 600, 20) as never);
    recoverStableViewport(view, { pos: l.from + 600, delta: 10 });
    expect(g.scrollTop()).toBe(610);
  });

  it('开换行后:先对齐该逻辑行,再在测量阶段按新布局坐标对到包含该位置的视觉行 + 原偏移', () => {
    const view = mount(true);
    const g = stubGeometry(view, { h: 100 });
    const l = long(view);
    vi.spyOn(view, 'lineBlockAt').mockReturnValue(block(l.from, l.to, 600, 3000) as never);
    // 更新阶段不许读坐标:第一步只用高度表。l.from + 1250 在行内第 13 个视觉行(行顶比逻辑行行顶低 12 × 20 = 240)
    const coords = stubWrappedCoords(view, l.from, 0, 1);
    const measure = vi.spyOn(view, 'requestMeasure').mockImplementation(() => {});
    recoverStableViewport(view, { pos: l.from + 1250, delta: 10 });
    expect(coords).not.toHaveBeenCalled();
    expect(g.scrollTop()).toBe(610);
    const req = measure.mock.calls[0]![0] as { read(v: EditorView): number; write(d: number, v: EditorView): void };
    req.write(req.read(view), view);
    expect(g.scrollTop()).toBe(600 + 240 + 10);
  });
});

describe('经 scrollIntoView 效果在新布局稳定后执行', () => {
  const handlers = (view: EditorView) => view.state.facet(EditorView.scrollHandler);
  const rangeOf = (effect: unknown) => (effect as { value: { range: SelectionRange } }).value.range;

  it('只认领 stableViewportEffect 发出的目标;别的滚动请求(同一位置也算)照常交给 CodeMirror', () => {
    const view = mount(false);
    const g = stubGeometry(view, { h: 9000 });
    const l = long(view);
    vi.spyOn(view, 'lineBlockAt').mockReturnValue(block(l.from, l.to, 600, 20) as never);
    const opts = { x: 'nearest', y: 'start', xMargin: 0, yMargin: 0 } as const;
    expect(handlers(view).some((h) => h(view, EditorSelection.cursor(l.from + 600, 1), opts))).toBe(false);
    expect(g.scrollTop()).toBe(9000);
    const effect = stableViewportEffect({ pos: l.from + 600, delta: 10 });
    expect(handlers(view).some((h) => h(view, rangeOf(effect), opts))).toBe(true);
    expect(g.scrollTop()).toBe(610);
  });
});

describe('tab 未挂载期间折行布局变了:切回时按视口顶部视觉行恢复(VSCode saveViewState 的 firstPosition + firstPositionDeltaTop)', () => {
  const handlers = (view: EditorView) => view.state.facet(EditorView.scrollHandler);
  const rangeOf = (effect: unknown) => (effect as { value: { range: SelectionRange } }).value.range;
  const opts = { x: 'nearest', y: 'start', xMargin: 0, yMargin: 0 } as const;

  function snapshotAtLongLineMiddle(layout: string) {
    const view = mount(true);
    stubGeometry(view, { h: 530 });
    Object.defineProperty(view.scrollDOM, 'clientHeight', { configurable: true, get: () => 400 });
    const l = long(view);
    vi.spyOn(view, 'lineBlockAtHeight').mockReturnValue(block(l.from, l.to, 400, 2000) as never);
    stubWrappedCoords(view, l.from, 0, 1);
    noteCodeEditorLayout(view, layout);
    return { entry: snapshotCodeEditorView(view), l };
  }

  it('卸载时的快照另记视口顶部视觉行开头的位置 + 偏移,以及当时的折行布局', () => {
    const { entry, l } = snapshotAtLongLineMiddle('wrap-on');
    expect(entry.stable).toEqual({ pos: l.from + 600, delta: 10 });
    expect(entry.layout).toBe('wrap-on');
  });

  it('切回时布局与保存时相同 → 用原像素快照(行为不变)', () => {
    const { entry } = snapshotAtLongLineMiddle('wrap-on');
    expect(restoredCodeEditorScroll(entry, 'wrap-on')).toBe(entry.scroll);
  });

  it('布局不同(如期间关了换行)→ 恢复效果由稳定视口认领:该视觉行所在逻辑行行顶 + 偏移对齐顶部', () => {
    const { entry, l } = snapshotAtLongLineMiddle('wrap-on');
    const effect = restoredCodeEditorScroll(entry, 'wrap-off');
    expect(effect).not.toBe(entry.scroll);
    const next = mount(false);
    const g = stubGeometry(next, { h: 9000 });
    vi.spyOn(next, 'lineBlockAt').mockReturnValue(block(l.from, l.to, 600, 20) as never);
    expect(handlers(next).some((h) => h(next, rangeOf(effect), opts))).toBe(true);
    expect(g.scrollTop()).toBe(610);
  });

  it('没记下视口顶部(滚在最顶)或不知道当时的布局 → 用原像素快照', () => {
    const view = mount(true);
    stubGeometry(view, { h: 0 });
    Object.defineProperty(view.scrollDOM, 'clientHeight', { configurable: true, get: () => 400 });
    noteCodeEditorLayout(view, 'wrap-on');
    const top = snapshotCodeEditorView(view);
    expect(restoredCodeEditorScroll(top, 'wrap-off')).toBe(top.scroll);
    const { entry } = snapshotAtLongLineMiddle('wrap-on');
    const unknown = { ...entry, layout: undefined };
    expect(restoredCodeEditorScroll(unknown, 'wrap-off')).toBe(entry.scroll);
  });
});
