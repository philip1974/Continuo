// @vitest-environment jsdom
// TDD:保存冲突差异视图的纯逻辑(jsdom 只为构造一个真实 MergeView 核对私有方法)。见同目录 README。
import { describe, expect, it, vi } from 'vitest';
import { MergeView } from '@codemirror/merge';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import {
  CONFLICT_DIFF_INLINE_BREAKPOINT,
  CONFLICT_DIFF_MAX_CHARS,
  chunkIndexAt,
  chunkToGoTo,
  conflictDiffLayoutFor,
  dirChangeTouchesFile,
  isConflictDiffTooLarge,
  lineNumberSpacerFor,
  remeasureMergeOnLayoutChange,
} from '@/panels/Editor/conflict-diff-model';

describe('isConflictDiffTooLarge', () => {
  it('两侧合计超过上限才算过大', () => {
    expect(isConflictDiffTooLarge(CONFLICT_DIFF_MAX_CHARS / 2, CONFLICT_DIFF_MAX_CHARS / 2)).toBe(false);
    expect(isConflictDiffTooLarge(CONFLICT_DIFF_MAX_CHARS / 2, CONFLICT_DIFF_MAX_CHARS / 2 + 1)).toBe(true);
  });
});

describe('chunkIndexAt', () => {
  const chunks = [
    { fromA: 0, endA: 5, fromB: 0, endB: 3 },
    { fromA: 20, endA: 30, fromB: 18, endB: 18 },
  ];
  it('按光标所在侧找块(含两端)', () => {
    expect(chunkIndexAt(chunks, 4, 'a')).toBe(0);
    expect(chunkIndexAt(chunks, 4, 'b')).toBe(-1);
    expect(chunkIndexAt(chunks, 30, 'a')).toBe(1);
    expect(chunkIndexAt(chunks, 18, 'b')).toBe(1);
  });
  it('不在任何块里 → -1', () => {
    expect(chunkIndexAt(chunks, 10, 'a')).toBe(-1);
    expect(chunkIndexAt([], 0, 'b')).toBe(-1);
  });
});

describe('dirChangeTouchesFile', () => {
  it('父目录相同且无文件名集合 → 命中', () => {
    expect(dirChangeTouchesFile('/w/src', undefined, '/w/src/a.ts')).toBe(true);
    expect(dirChangeTouchesFile('/w/src', null, '/w/src/a.ts')).toBe(true);
  });
  it('文件名集合含该文件(大小写 / NFC 折叠)→ 命中;不含 → 不命中', () => {
    expect(dirChangeTouchesFile('/w/src', ['b.ts', 'a.ts'], '/w/src/a.ts')).toBe(true);
    expect(dirChangeTouchesFile('/w/src', ['b.ts'], '/w/src/a.ts')).toBe(false);
    expect(dirChangeTouchesFile('/w', ['한.md'.normalize('NFD')], '/w/한.md'.normalize('NFC'))).toBe(true);
  });
  it('别的目录不命中;符号链接按真实目标也能命中', () => {
    expect(dirChangeTouchesFile('/w/lib', undefined, '/w/src/a.ts')).toBe(false);
    expect(dirChangeTouchesFile('/real', ['t.ts'], '/w/link.ts', '/real/t.ts')).toBe(true);
  });
});

describe('conflictDiffLayoutFor(VSCode useInlineViewWhenSpaceIsLimited,width <= 900 → 内联)', () => {
  it('≤ 900 内联,> 900 并排', () => {
    expect(CONFLICT_DIFF_INLINE_BREAKPOINT).toBe(900);
    expect(conflictDiffLayoutFor(900, 'split')).toBe('unified');
    expect(conflictDiffLayoutFor(196, 'split')).toBe('unified');
    expect(conflictDiffLayoutFor(901, 'unified')).toBe('split');
  });
  it('宽度未知(0 / NaN:隐藏或尚未布局)→ 保持当前布局', () => {
    expect(conflictDiffLayoutFor(0, 'split')).toBe('split');
    expect(conflictDiffLayoutFor(0, 'unified')).toBe('unified');
    expect(conflictDiffLayoutFor(Number.NaN, 'unified')).toBe('unified');
  });
});

describe('lineNumberSpacerFor(并排两侧行号 gutter 共用宽度占位)', () => {
  it('取两侧较长文档行数的位数个 9,与哪一侧较长无关', () => {
    expect(lineNumberSpacerFor(1101, 302)).toBe('9999');
    expect(lineNumberSpacerFor(302, 1101)).toBe('9999');
    expect(lineNumberSpacerFor(99, 9)).toBe('99');
    expect(lineNumberSpacerFor(100, 1)).toBe('999');
    expect(lineNumberSpacerFor(1, 1)).toBe('9');
  });
});

describe('remeasureMergeOnLayoutChange(行高 / 视口变化后 MergeView 下一帧必重算对齐占位)', () => {
  const merge = () => ({ scheduleMeasure: vi.fn() });

  it('行高或视口变化 → scheduleMeasure(true)(mustMeasure:已排着的那一帧也要测)', () => {
    for (const u of [
      { heightChanged: true, viewportChanged: false },
      { heightChanged: false, viewportChanged: true },
    ]) {
      const m = merge();
      remeasureMergeOnLayoutChange(u, m);
      expect(m.scheduleMeasure).toHaveBeenCalledExactlyOnceWith(true);
    }
  });

  it('其它更新不排测量;还没有 MergeView / 没有该私有方法时不做', () => {
    const m = merge();
    remeasureMergeOnLayoutChange({ heightChanged: false, viewportChanged: false }, m);
    expect(m.scheduleMeasure).not.toHaveBeenCalled();
    expect(() => remeasureMergeOnLayoutChange({ heightChanged: true, viewportChanged: true }, null)).not.toThrow();
    expect(() => remeasureMergeOnLayoutChange({ heightChanged: true, viewportChanged: true }, {})).not.toThrow();
  });

  // 上游行为守护(升级 @codemirror/merge 时此处先失败:核对上游是否已修跳过测量的问题、私有方法是否仍按 mustMeasure 生效)。
  // 左侧行 5 前有一个只在左侧的块级部件(估计高 200px,jsdom 不量 DOM、高度表用估计值):视口深入未改动大段后,视口顶的同步
  // 占位应在右侧补上这 200px —— 只有 MergeView 重算占位(updateSpacers)才会出现。
  it('真实 MergeView:已排着一帧(非文档事务)时视口变化被跳过,那一帧也不测;scheduleMeasure(true) 让那一帧必测', async () => {
    const extra = new (class extends WidgetType {
      toDOM(): HTMLElement {
        return document.createElement('div');
      }
      get estimatedHeight(): number {
        return 200;
      }
    })();
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    const lines = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
    const mv = new MergeView({
      a: {
        doc: `${lines}\nA`,
        extensions: EditorView.decorations.of(
          Decoration.set(Decoration.widget({ widget: extra, block: true, side: -1 }).range(30)),
        ),
      },
      b: { doc: `${lines}\nB` },
      parent: document.body,
    });
    const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    /** 右侧在文档中间(视口顶同步处)的占位高度;没有为 0。 */
    const midSpacerB = (): number => {
      let h = 0;
      for (const el of mv.b.contentDOM.querySelectorAll<HTMLElement>('.cm-mergeSpacer')) {
        const pos = mv.b.posAtDOM(el);
        if (pos > 0 && pos < mv.b.state.doc.length - 1) h += parseFloat(el.style.height);
      }
      return h;
    };
    const scrollBoth = (line: number) => {
      for (const v of [mv.a, mv.b]) {
        v.dispatch({ effects: EditorView.scrollIntoView(v.state.doc.line(line).from, { y: 'start' }) });
      }
    };
    try {
      await frame();
      await frame();
      expect(midSpacerB()).toBe(0);
      // 非文档事务(此处滚动目标本身)排一帧 mustMeasure = false;同一更新里的视口变化被 MergeView 跳过
      scrollBoth(2000);
      expect(mv.a.viewport.from).toBeGreaterThan(1000);
      await frame();
      await frame();
      expect(midSpacerB()).toBe(0);
      scrollBoth(2500);
      (mv as unknown as { scheduleMeasure: (must: boolean) => void }).scheduleMeasure(true);
      await frame();
      await frame();
      // 补上左侧部件高度(jsdom 的估计行高另有一行之差,不细究)
      expect(midSpacerB()).toBeGreaterThanOrEqual(200);
    } finally {
      mv.destroy();
    }
  });
});

// VSCode diffEditorWidget.goToDiff:按修改侧行号选块,两头循环
describe('chunkToGoTo', () => {
  // 每行 10 个字符:位置 → 行号
  const lineOf = (pos: number) => Math.floor(pos / 10) + 1;
  const chunk = (line: number, lines = 1) => ({ fromA: 0, endA: 0, fromB: (line - 1) * 10, endB: (line - 1 + lines) * 10 });
  it('只有一处差异、光标在其后一行行首:上一处 / 下一处都跳到它(此前不动)', () => {
    const one = [chunk(2)];
    expect(chunkToGoTo(one, 20, 1, lineOf)).toBe(0);
    expect(chunkToGoTo(one, 20, -1, lineOf)).toBe(0);
  });
  it('多行块中间按上一处 → 回到本块起点;下一处取起始行大于光标行的', () => {
    const two = [chunk(2, 3), chunk(8)];
    expect(chunkToGoTo(two, 25, -1, lineOf)).toBe(0);
    expect(chunkToGoTo(two, 25, 1, lineOf)).toBe(1);
    expect(chunkToGoTo(two, 75, 1, lineOf)).toBe(0);
    expect(chunkToGoTo(two, 5, -1, lineOf)).toBe(1);
    expect(chunkToGoTo([], 0, 1, lineOf)).toBe(-1);
  });
});
