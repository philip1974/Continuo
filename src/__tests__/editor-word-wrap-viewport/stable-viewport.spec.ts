// @vitest-environment jsdom
// 换行布局变化前后视口顶部那一视觉行不动(VSCode _captureStableViewport / StableViewport.recoverViewportStart)。见同目录 README.md。
// jsdom 无布局:真实 EditorView + 打桩几何(滚动位置 / 行块 / 坐标);真实渲染下的端到端见 tests/e2e/editor-word-wrap-viewport.spec.ts。
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import { BlockType, EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

function mount(wrap: boolean, doc = DOC): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc, extensions: [stableViewport, wrap ? EditorView.lineWrapping : []] }),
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

  it('祖先 CSS 缩放中(如 scale 0.98):按 scrollTop 查视口顶部所在行,不按含缩放的屏幕距离', () => {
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
    // 更新阶段不许读坐标:第一步只用高度表 + 行内按字符比例估计(1250 / 6000 × 3000 = 625)。l.from + 1250 在行内第 13 个
    // 视觉行(行顶比逻辑行行顶低 12 × 20 = 240)
    const coords = stubWrappedCoords(view, l.from, 0, 1);
    const measure = vi.spyOn(view, 'requestMeasure').mockImplementation(() => {});
    recoverStableViewport(view, { pos: l.from + 1250, delta: 10 });
    expect(coords).not.toHaveBeenCalled();
    expect(l.to - l.from).toBe(6000);
    expect(g.scrollTop()).toBe(600 + 625 + 10);
    const req = measure.mock.calls[0]![0] as { read(v: EditorView): number; write(d: number, v: EditorView): void };
    req.write(req.read(view), view);
    expect(g.scrollTop()).toBe(600 + 240 + 10);
  });

  // 第 295 轮 B 组:视口上方多行折行时改字号,恢复滚到目标后目标上方刚渲染的行量出实际高度,CodeMirror 在同一轮测量末尾按
  // 本轮开始时的滚动锚点(恢复前视口顶的行)再挪一次 → 偏 1–4 个视觉行。下一帧按坐标再核对、校正,直到对齐(有上限)。
  it('同一轮测量末尾 CodeMirror 按旧锚点再挪动:下一帧再按坐标校正,对齐后停止;一直对不齐也有轮数上限', () => {
    const view = mount(true);
    const g = stubGeometry(view, { h: 100 });
    const l = long(view);
    vi.spyOn(view, 'lineBlockAt').mockReturnValue(block(l.from, l.to, 600, 3000) as never);
    stubWrappedCoords(view, l.from, 0, 1);
    const measure = vi.spyOn(view, 'requestMeasure').mockImplementation(() => {});
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    type Req = { read(v: EditorView): number | null; write(d: number | null, v: EditorView): void };
    /** 依次执行尚未执行的测量请求(每个只执行一次) */
    let done = 0;
    const runPending = () => {
      while (done < measure.mock.calls.length) {
        const req = measure.mock.calls[done++]![0] as Req;
        req.write(req.read(view), view);
      }
    };
    const nextFrame = () => frames.splice(0).forEach((cb) => cb(0));
    recoverStableViewport(view, { pos: l.from + 1250, delta: 10 });
    runPending();
    expect(g.scrollTop()).toBe(850);
    // CodeMirror 的锚点修正把视口挪下 63px
    view.scrollDOM.scrollTop += 63;
    nextFrame();
    runPending();
    expect(g.scrollTop()).toBe(850);
    // 已对齐:再核对一次不挪动,不再继续
    nextFrame();
    runPending();
    expect(g.scrollTop()).toBe(850);
    nextFrame();
    expect(frames).toEqual([]);
    expect(done).toBe(measure.mock.calls.length);
    // 每帧都被挪开:有限轮后停止
    const before = done;
    recoverStableViewport(view, { pos: l.from + 1250, delta: 10 });
    for (let i = 0; i < 50; i++) {
      runPending();
      view.scrollDOM.scrollTop += 63;
      nextFrame();
    }
    expect(frames).toEqual([]);
    expect(done - before).toBeGreaterThan(1);
    expect(done - before).toBeLessThan(10);
  });

  it('目标行不折行(关换行)也在之后的帧按高度表核对,被挪开则校正', () => {
    const view = mount(false);
    const g = stubGeometry(view, { h: 9000 });
    const l = long(view);
    vi.spyOn(view, 'lineBlockAt').mockReturnValue(block(l.from, l.to, 600, 20) as never);
    const measure = vi.spyOn(view, 'requestMeasure').mockImplementation(() => {});
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    const run = (i: number) => {
      const req = measure.mock.calls[i]![0] as { read(v: EditorView): number | null; write(d: number | null, v: EditorView): void };
      req.write(req.read(view), view);
    };
    recoverStableViewport(view, { pos: l.from + 600, delta: 10 });
    expect(g.scrollTop()).toBe(610);
    run(0);
    expect(g.scrollTop()).toBe(610);
    view.scrollDOM.scrollTop += 40;
    frames.splice(0).forEach((cb) => cb(0));
    run(1);
    expect(g.scrollTop()).toBe(610);
  });

  // 第 296 轮 A1 复审:复核期间的跳转(选区移到文末 + scrollIntoView)被下一帧的校正拉回恢复位置。同兄弟实现
  // codemirror-mode-anchor 的 restoredTopLineScrollHandler:出现选区 / 文档变化、带滚动的事务、别的滚动目标或用户滚动即永久停止。
  it.each<[string, (view: EditorView) => void]>([
    ['选区变化', (v) => v.dispatch({ selection: { anchor: v.state.doc.length } })],
    ['文档变化', (v) => v.dispatch({ changes: { from: 0, insert: 'x' } })],
    ['带 scrollIntoView 的事务', (v) => v.dispatch({ scrollIntoView: true })],
    [
      '别的滚动目标',
      (v) =>
        v.state
          .facet(EditorView.scrollHandler)
          .some((h) => h(v, EditorSelection.cursor(0), { x: 'nearest', y: 'center', xMargin: 0, yMargin: 0 })),
    ],
    ['滚轮', (v) => v.scrollDOM.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))],
    ['按键', (v) => v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))],
  ])('复核期间出现%s:不再校正,停止复核', (_name, interrupt) => {
    const view = mount(true);
    const g = stubGeometry(view, { h: 100 });
    const l = long(view);
    vi.spyOn(view, 'lineBlockAt').mockReturnValue(block(l.from, l.to, 600, 3000) as never);
    stubWrappedCoords(view, l.from, 0, 1);
    const measure = vi.spyOn(view, 'requestMeasure').mockImplementation(() => {});
    // jsdom 无布局:不让挂载后的 IntersectionObserver 回调直接跑 CodeMirror 的测量(排着滚动目标时会读文字矩形)
    vi.spyOn(view as unknown as { measure(): void }, 'measure').mockImplementation(() => {});
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    type Req = { read(v: EditorView): number | null; write(d: number | null, v: EditorView): void };
    let done = 0;
    const runPending = () => {
      while (done < measure.mock.calls.length) {
        const req = measure.mock.calls[done++]![0] as Req | undefined;
        if (req?.write) req.write(req.read(view), view); // 跳过 CodeMirror 自己的(无参)测量请求
      }
    };
    recoverStableViewport(view, { pos: l.from + 1250, delta: 10 });
    runPending();
    expect(g.scrollTop()).toBe(850);
    interrupt(view);
    view.scrollDOM.scrollTop = 11_000; // 跳转 / 用户滚动后的位置
    for (let i = 0; i < 5; i++) {
      frames.splice(0).forEach((cb) => cb(0));
      runPending();
    }
    expect(g.scrollTop()).toBe(11_000);
  });
});

// 第 266 轮 B 组:@codemirror/merge 并排时两侧编辑器随内容撑高(自身 scrollDOM 不滚动),在外层 .cm-mergeView 里一起滚动 →
// 按外层滚动容器记下 / 恢复(修前 scrollTop 恒 0 不记,冲突比较切换换行后视口跳到文末 / 文首)。
describe('外层滚动容器(@codemirror/merge 并排)', () => {
  it('视口顶部按外层 .cm-mergeView 的位置记下,恢复时滚动外层', () => {
    const outer = document.createElement('div');
    outer.className = 'cm-mergeView';
    document.body.appendChild(outer);
    const view = new EditorView({ parent: outer, state: EditorState.create({ doc: DOC, extensions: [stableViewport] }) });
    views.push(view);
    let scrollTop = 530;
    Object.defineProperty(outer, 'scrollTop', { configurable: true, get: () => scrollTop, set: (v: number) => void (scrollTop = v) });
    vi.spyOn(outer, 'getBoundingClientRect').mockReturnValue({ top: 100, left: 0, height: 400 } as DOMRect);
    Object.defineProperty(view, 'documentTop', { configurable: true, get: () => 100 - scrollTop });
    const l = long(view);
    const at = vi.spyOn(view, 'lineBlockAtHeight').mockReturnValue(block(l.from, l.to, 520, 20) as never);
    expect(captureStableViewport(view)).toEqual({ pos: l.from, delta: 10 });
    expect(at).toHaveBeenCalledWith(530);
    // 关换行后行顶变了:滚外层,自身 scrollDOM 不动
    vi.spyOn(view, 'lineBlockAt').mockReturnValue(block(l.from, l.to, 600, 20) as never);
    recoverStableViewport(view, { pos: l.from, delta: 10 });
    expect(scrollTop).toBe(610);
    expect(view.scrollDOM.scrollTop).toBe(0);
  });

  // 第 297 轮 A1 复审:冲突比较只对右侧发起恢复,复核滚动两侧共用的 .cm-mergeView;左侧的跳转(选区到文末 + scrollIntoView)、
  // 左侧按键或共用滚动条上的滚轮都滚动这个容器,修前只看右侧视图自己 → 下一帧被拉回恢复位置
  it.each<[string, (a: EditorView, outer: HTMLElement) => void]>([
    ['另一侧选区移到文末 + scrollIntoView', (a) => a.dispatch({ selection: { anchor: a.state.doc.length }, scrollIntoView: true })],
    ['另一侧按键', (a) => a.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))],
    ['共用滚动条上的滚轮', (_a, outer) => outer.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))],
  ])('并排两侧共用滚动容器:复核期间%s → 停止复核', (_name, interrupt) => {
    const outer = document.createElement('div');
    outer.className = 'cm-mergeView';
    document.body.appendChild(outer);
    const mk = () => {
      const v = new EditorView({ parent: outer, state: EditorState.create({ doc: DOC, extensions: [stableViewport] }) });
      views.push(v);
      // jsdom 无布局:不让 CodeMirror 自己的测量读文字矩形
      vi.spyOn(v as unknown as { measure(): void }, 'measure').mockImplementation(() => {});
      return v;
    };
    const a = mk();
    const b = mk();
    let scrollTop = 9000;
    Object.defineProperty(outer, 'scrollTop', { configurable: true, get: () => scrollTop, set: (v: number) => void (scrollTop = v) });
    vi.spyOn(outer, 'getBoundingClientRect').mockReturnValue({ top: 100, left: 0, height: 400 } as DOMRect);
    Object.defineProperty(b, 'documentTop', { configurable: true, get: () => 100 - scrollTop });
    const l = long(b);
    vi.spyOn(b, 'lineBlockAt').mockReturnValue(block(l.from, l.to, 600, 20) as never);
    const measure = vi.spyOn(b, 'requestMeasure').mockImplementation(() => {});
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    type Req = { read(v: EditorView): number | null; write(d: number | null, v: EditorView): void };
    let done = 0;
    const runPending = () => {
      while (done < measure.mock.calls.length) {
        const req = measure.mock.calls[done++]![0] as Req | undefined;
        if (req?.write) req.write(req.read(b), b);
      }
    };
    recoverStableViewport(b, { pos: l.from, delta: 10 });
    runPending();
    expect(scrollTop).toBe(610);
    interrupt(a, outer);
    scrollTop = 11_000;
    for (let i = 0; i < 5; i++) {
      frames.splice(0).forEach((cb) => cb(0));
      runPending();
    }
    expect(scrollTop).toBe(11_000);
  });
});

// 第 157 轮:CodeMirror 只渲染超长折行(2 万字符以上)视口附近约 1 万字符,其余换成按字符比例估计高度的占位块(LineGap)。
// 模型:第 31 行 8 万字符,真实排版每 100 字符一个 20px 视觉行(共 16000px),高度表估计 17600px;已渲染片段 = 视口顶对应字符
// (按估计比例)前后 1 万字符(开头取整到 100),前后占位块高 = 17600 × 字符比例;占位里的位置只有占位块的坐标(同 LineGapWidget)。
describe('超长折行的行内占位(LineGap)', () => {
  const LEN = 80_000;
  const EST = 17_600;
  const BLOCK_TOP = 600;
  const LONG_DOC = [...Array.from({ length: 30 }, (_, i) => `l${i + 1}`), 'x'.repeat(LEN), 'tail'].join('\n');
  // 超长行让 CodeMirror 在 jsdom 里量文字尺寸(Range 几何 API jsdom 没有)
  beforeEach(() => {
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  });

  /** 挂载后先让 CodeMirror 首轮测量(jsdom 的 IntersectionObserver 桩在微任务里触发)跑完,之后不再测量(几何全由桩给)。 */
  async function mountLong(): Promise<EditorView> {
    const view = mount(true, LONG_DOC);
    await new Promise((r) => setTimeout(r, 0));
    // measure 是 CodeMirror 内部方法(类型上不公开)
    vi.spyOn(view as unknown as { measure: () => void }, 'measure').mockImplementation(() => {});
    // 首轮测量量出的内容区上内边距不计(与其它用例同口径:视口顶高度 = scrollTop)
    Object.defineProperty(view, 'documentPadding', { configurable: true, get: () => ({ top: 0, bottom: 0 }) });
    return view;
  }

  function stubLongLine(view: EditorView, g: { scrollTop(): number }) {
    const l = view.state.doc.line(31);
    const b = block(l.from, l.to, BLOCK_TOP, EST);
    vi.spyOn(view, 'lineBlockAt').mockReturnValue(b as never);
    vi.spyOn(view, 'lineBlockAtHeight').mockReturnValue(b as never);
    // 片段边界与原有占位差不到 5000 字符时沿用(同 CodeMirror ensureLineGaps 按 halfMargin 复用占位)
    let cur: { from: number; to: number } | null = null;
    const seg = () => {
      const c = ((g.scrollTop() - BLOCK_TOP) / EST) * LEN;
      const next = {
        from: Math.max(0, Math.floor((c - 10_000) / 100) * 100),
        to: Math.min(LEN, Math.ceil(c + 10_000)),
      };
      if (!cur || Math.abs(cur.from - next.from) >= 5000 || Math.abs(cur.to - next.to) >= 5000) cur = next;
      return cur;
    };
    // 滚动容器顶 y = 100 对应高度坐标 scrollTop
    const lineTop = () => 100 + BLOCK_TOP - g.scrollTop();
    Object.defineProperty(view, 'visibleRanges', {
      configurable: true,
      get: () => {
        const s = seg();
        const doc = view.state.doc.length;
        return [
          ...(s.from > 0 ? [{ from: 0, to: l.from }, { from: l.from + s.from, to: l.from + s.to }] : [{ from: 0, to: l.from + s.to }]),
          ...(s.to < LEN ? [{ from: l.to, to: doc }] : []),
        ];
      },
    });
    const lineEl = view.contentDOM.appendChild(document.createElement('div'));
    lineEl.className = 'cm-line';
    vi.spyOn(lineEl, 'getBoundingClientRect').mockImplementation(() => ({ top: lineTop() }) as DOMRect);
    vi.spyOn(view, 'domAtPos').mockReturnValue({ node: lineEl, offset: 0 });
    vi.spyOn(view, 'coordsAtPos').mockImplementation((pos: number) => {
      const s = seg();
      const p = pos - l.from;
      const lead = (EST * s.from) / LEN;
      const top = lineTop();
      if (p < s.from) return { top, bottom: top + lead, left: 0, right: 0 };
      const rows = Math.floor((Math.min(p, s.to) - s.from) / 100);
      if (p >= s.to && s.to < LEN) {
        const t = top + lead + Math.ceil((s.to - s.from) / 100) * 20;
        return { top: t, bottom: t + (EST * (LEN - s.to)) / LEN, left: 0, right: 0 };
      }
      return { top: top + lead + rows * 20 + 3, bottom: top + lead + rows * 20 + 17, left: 0, right: 0 };
    });
    return l;
  }

  it('记下:视口顶部在行内占位块之后的片段里 → 该视觉行开头 + 相对其实际行顶的偏移(不在「行顶 + 整数个行高」的格上)', async () => {
    const view = await mountLong();
    const g = stubGeometry(view, { h: 13_620 });
    const l = stubLongLine(view, g);
    // 片段从第 49100 个字符开始,前面占位 17600 × 49100 / 80000 = 10802px;视口顶相对行顶 13020 → 片段第 110 个视觉行
    //(行顶 10802 + 2200 = 13002)之下 18px,该视觉行从第 60100 个字符开始
    expect(captureStableViewport(view)).toEqual({ pos: l.from + 60_100, delta: 18 });
  });

  it('恢复:先按字符比例估计滚到行内目标附近(让它渲染出来,不落进占位),测量阶段再按实际坐标对齐', async () => {
    const view = await mountLong();
    const g = stubGeometry(view, { h: 300 });
    const l = stubLongLine(view, g);
    const measure = vi.spyOn(view, 'requestMeasure').mockImplementation(() => {});
    recoverStableViewport(view, { pos: l.from + 60_000, delta: 7 });
    expect(g.scrollTop()).toBe(BLOCK_TOP + EST * 0.75 + 7);
    const req = measure.mock.calls[0]![0] as { read(v: EditorView): number; write(d: number, v: EditorView): void };
    req.write(req.read(view), view);
    // 该视觉行行顶在视口顶之上 7px(滚动容器顶 y = 100;字符矩形在行框内 3px 处)
    expect(view.coordsAtPos(l.from + 60_000)!.top - 3).toBe(100 - 7);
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
