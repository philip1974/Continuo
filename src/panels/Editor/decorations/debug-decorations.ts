import {
  ChangeSet,
  Prec,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Text,
  type Extension,
} from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutter } from '@codemirror/view';
import { tWithFallback } from '@/i18n';
import { documentChanges } from '../minimal-change';
import { mapBreakpointLine, provideDebugDecorationsApplier } from './debug-decoration-sync';

export type DebugDecorationsState = {
  breakpointLines: readonly number[];
  /** 其中调试进行中未验证的断点行(VSCode debug-breakpoint-unverified:灰色空心圆)。缺省 = 无。 */
  unverifiedLines?: readonly number[];
  execLine: number | null;
  /**
   * 其它已停下会话的停止行(各自的顶帧):只整行黄底,不画 gutter 箭头(VSCode callStackEditorContribution:所有会话已停下线程的
   * 顶帧都加 TOP_STACK_FRAME_DECORATION,TOP_STACK_FRAME_MARGIN 只给聚焦的会话)。缺省 = 无。
   */
  otherStopLines?: readonly number[];
};

type ExecLines = { readonly line: number | null; readonly others: readonly number[] };

type BreakpointLines = { readonly lines: readonly number[]; readonly unverified: readonly number[] };

const NO_BREAKPOINTS: BreakpointLines = { lines: [], unverified: [] };

const setBreakpointLinesEffect = StateEffect.define<BreakpointLines>();
const setExecLineEffect = StateEffect.define<ExecLines>();

type DebugGutterKind = 'breakpoint' | 'breakpoint-unverified' | 'exec' | 'exec-on-breakpoint';

const MARKER_CLASS: Readonly<Record<DebugGutterKind, string>> = {
  breakpoint: 'cm-debug-breakpoint-marker',
  'breakpoint-unverified': 'cm-debug-breakpoint-marker cm-debug-breakpoint-unverified',
  exec: 'cm-debug-exec-marker',
  'exec-on-breakpoint': 'cm-debug-exec-marker cm-debug-exec-on-breakpoint',
};

const MARKER_LABEL: Readonly<Record<DebugGutterKind, readonly [string, string]>> = {
  breakpoint: ['editor.debug_gutter.breakpoint', 'Breakpoint'],
  'breakpoint-unverified': ['panels.debug.breakpoint.unverified', 'Unverified Breakpoint'],
  exec: ['editor.debug_gutter.exec', 'Current execution line'],
  'exec-on-breakpoint': ['editor.debug_gutter.exec_on_breakpoint', 'Breakpoint, current execution line'],
};

/**
 * 断点 gutter 的标记:断点红点;当前执行行箭头(VSCode glyph margin 的 debug-stackframe 图标,黄色
 * debugIcon.breakpointCurrentStackframeForeground);同一行两者都有 → 组合标记:箭头里嵌红点(VSCode 断点 + 栈帧同一 glyph 时
 * 的 codicon-debug-breakpoint.codicon-debug-stackframe 组合:箭头 + 内嵌圆点),红点不被箭头盖住。读屏标签(title / aria-label)
 * 说明是哪一种。
 */
class DebugGutterMarker extends GutterMarker {
  constructor(readonly kind: DebugGutterKind) {
    super();
  }

  eq(other: GutterMarker): boolean {
    return other instanceof DebugGutterMarker && other.kind === this.kind;
  }

  toDOM(): Node {
    const marker = document.createElement('span');
    marker.className = MARKER_CLASS[this.kind];
    const [key, fallback] = MARKER_LABEL[this.kind];
    const label = tWithFallback(key, fallback);
    marker.setAttribute('role', 'img');
    marker.setAttribute('aria-label', label);
    marker.title = label;
    return marker;
  }
}

const breakpointMarker = new DebugGutterMarker('breakpoint');
const unverifiedBreakpointMarker = new DebugGutterMarker('breakpoint-unverified');
const execMarker = new DebugGutterMarker('exec');
const execOnBreakpointMarker = new DebugGutterMarker('exec-on-breakpoint');

function validLine(state: EditorView['state'], line: number | null): line is number {
  return line !== null && Number.isInteger(line) && line >= 1 && line <= state.doc.lines;
}

/** 断点行 + 执行行 → gutter 标记(同一行两者都有时只放组合标记)。 */
function createGutterMarkers(
  state: EditorView['state'],
  breakpoints: BreakpointLines,
  execLine: number | null,
): RangeSet<GutterMarker> {
  const builder = new RangeSetBuilder<GutterMarker>();
  const exec = validLine(state, execLine) ? execLine : null;
  const lines = new Set(breakpoints.lines.filter((line) => validLine(state, line)));
  const unverified = new Set(breakpoints.unverified);
  const all = Array.from(exec === null ? lines : new Set([...lines, exec])).sort((a, b) => a - b);
  for (const lineNumber of all) {
    const from = state.doc.line(lineNumber).from;
    const marker =
      lineNumber !== exec
        ? unverified.has(lineNumber)
          ? unverifiedBreakpointMarker
          : breakpointMarker
        : lines.has(lineNumber)
          ? execOnBreakpointMarker
          : execMarker;
    builder.add(from, from, marker);
  }
  return builder.finish();
}

/** 执行行与其它会话的停止行:整行黄底(同一行只画一次)。 */
function createExecLineDecorations(state: EditorView['state'], exec: ExecLines): DecorationSet {
  const lines = [...new Set([exec.line, ...exec.others])].filter((line) => validLine(state, line)).sort((a, b) => a - b);
  if (lines.length === 0) return Decoration.none;
  const deco = Decoration.line({ class: 'cm-debug-exec-line' });
  return Decoration.set(lines.map((line) => deco.range(state.doc.line(line).from)));
}

// 两个 field 都把「行号」(store 里的事实来源)和据此算出的装饰一起存。文档一变就按行号重建,而不是让
// CodeMirror 把旧装饰随文本映射:同一文档有多个视图(各编辑器组)时各自映射会与 store 脱节。断点随文本移动(VSCode
// 断点装饰随编辑映射并回写断点)在 store 里做一次:发起编辑的视图经 moveBreakpointsWithEdit、磁盘重载经
// debug-decoration-sync 按新旧内容差异,改完 store 再按新行号推回各视图(同一调用栈内,不留旧位置的一帧)。
const breakpointLinesField = StateField.define<BreakpointLines>({
  create: () => NO_BREAKPOINTS,
  update(value, transaction) {
    let lines = value;
    for (const effect of transaction.effects) {
      if (effect.is(setBreakpointLinesEffect)) lines = effect.value;
    }
    return lines;
  },
});

const execLineDecorationField = StateField.define<ExecLines & { readonly decorations: DecorationSet }>({
  create: () => ({ line: null, others: [], decorations: Decoration.none }),
  update(value, transaction) {
    let exec: ExecLines = value;
    let changed = false;
    for (const effect of transaction.effects) {
      if (effect.is(setExecLineEffect)) {
        exec = effect.value;
        changed = true;
      }
    }
    if (!changed && !transaction.docChanged) return value;
    return { line: exec.line, others: exec.others, decorations: createExecLineDecorations(transaction.state, exec) };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

// gutter 标记由上面两个 field 的行号算出(同一行断点 + 执行行合成一个标记);任一行号变化或文档变化时重建。
const debugGutterMarkersField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, transaction) {
    const lines = transaction.state.field(breakpointLinesField);
    const exec = transaction.state.field(execLineDecorationField).line;
    // 起始状态可能没有这两个 field(关闭时留存的撤销历史只带文档 / 选区 / 折叠 / 历史,重开时 reconfigure 加回来)
    if (
      !transaction.docChanged &&
      lines === transaction.startState.field(breakpointLinesField, false) &&
      exec === transaction.startState.field(execLineDecorationField, false)?.line
    ) {
      return value;
    }
    return createGutterMarkers(transaction.state, lines, exec);
  },
});

const debugDecorationsHostExtension: Extension = [
  breakpointLinesField,
  execLineDecorationField,
  debugGutterMarkersField,
  // gutter 按扩展优先级 / 顺序从左到右排:Prec.high 让断点列排在 basicSetup 的行号、折叠之前(VSCode 从外到内
  // glyph margin → 行号 → 折叠),与编辑器里扩展的排列顺序无关。
  Prec.high(
    gutter({
      class: 'cm-breakpoint-gutter',
      markers: (view) => view.state.field(debugGutterMarkersField),
    }),
  ),
  EditorView.baseTheme({
    '.cm-breakpoint-gutter': {
      minWidth: '16px',
    },
    '.cm-breakpoint-gutter .cm-gutterElement': {
      minWidth: '16px',
      padding: '0 4px',
      position: 'relative',
    },
    '.cm-debug-breakpoint-marker': {
      display: 'inline-block',
      width: '8px',
      height: '8px',
      borderRadius: '50%',
      backgroundColor: 'var(--color-debug-breakpoint)',
      verticalAlign: 'middle',
    },
    // 调试进行中未验证的断点:灰色空心圆(VSCode codicon debug-breakpoint-unverified,debugIcon.breakpointUnverifiedForeground)。
    '.cm-debug-breakpoint-marker.cm-debug-breakpoint-unverified': {
      boxSizing: 'border-box',
      backgroundColor: 'transparent',
      border: '1.5px solid var(--color-debug-breakpoint-unverified)',
    },
    // 执行行黄底(VSCode editor.stackFrameHighlightBackground):整行装饰的「基底」层(background-color),当前行 /
    // 查找范围的覆盖层(background-image,见 code-editor-theme)叠在其上。选择器带 .cm-line 抬高优先级:光标在执行行上时
    // 编辑器主题盖默认当前行色的透明底不得刷掉它(否则看起来只是普通当前行)。
    '.cm-line.cm-debug-exec-line': {
      backgroundColor: 'var(--color-debug-exec-line)',
    },
    // 右指箭头(VSCode codicon debug-stackframe),居中叠在断点 gutter 格子里。
    '.cm-debug-exec-marker': {
      position: 'absolute',
      left: '50%',
      top: '50%',
      width: '10px',
      height: '10px',
      transform: 'translate(-50%, -50%)',
      clipPath: 'polygon(0 15%, 55% 15%, 100% 50%, 55% 85%, 0 85%)',
      backgroundColor: 'var(--color-debug-exec-marker)',
      pointerEvents: 'none',
    },
    // 组合标记:箭头主体里嵌断点红点(在箭头的裁剪范围内,红点仍可见)。红点外描一圈画布色:红 / 黄两色亮度接近
    //(亮色 #d32f2f / #a87700 仅 1.26:1,红色盲下更难分),靠这圈底色把红点从箭头里分出来。
    '.cm-debug-exec-marker.cm-debug-exec-on-breakpoint::after': {
      content: '""',
      position: 'absolute',
      left: '1px',
      top: '50%',
      width: '5px',
      height: '5px',
      borderRadius: '50%',
      transform: 'translateY(-50%)',
      backgroundColor: 'var(--color-debug-breakpoint)',
      boxShadow: '0 0 0 1px var(--md-surface)',
    },
    // 强制颜色(Windows 高对比度):背景色被抹成 Canvas,只靠 background-color 画的红点 / 箭头 / 执行行黄底全部消失。
    // VSCode 的断点 / 执行箭头是 codicon 字形(前景色),高对比度下仍按系统前景色画出;这里用 forced-color-adjust: none
    // 保住背景并改系统色:红点 CanvasText、箭头 Highlight、箭头里的红点 HighlightText(与箭头必有对比);执行行画 1px
    // Highlight 轮廓(底色交给系统,文字照常 CanvasText)。
    '@media (forced-colors: active)': {
      '.cm-debug-breakpoint-marker': { forcedColorAdjust: 'none', backgroundColor: 'CanvasText' },
      '.cm-debug-breakpoint-marker.cm-debug-breakpoint-unverified': {
        backgroundColor: 'transparent',
        borderColor: 'CanvasText',
      },
      '.cm-debug-exec-marker': { forcedColorAdjust: 'none', backgroundColor: 'Highlight' },
      '.cm-debug-exec-marker.cm-debug-exec-on-breakpoint::after': {
        forcedColorAdjust: 'none',
        backgroundColor: 'HighlightText',
        boxShadow: 'none',
      },
      '.cm-line.cm-debug-exec-line': { outline: '1px solid Highlight', outlineOffset: '-1px' },
    },
  }),
];

export function debugDecorationsExtension(): Extension {
  return debugDecorationsHostExtension;
}

export function setDebugDecorations(view: EditorView, state: DebugDecorationsState): void {
  view.dispatch({
    effects: [
      setBreakpointLinesEffect.of({ lines: state.breakpointLines, unverified: state.unverifiedLines ?? [] }),
      setExecLineEffect.of({ line: state.execLine, others: state.otherStopLines ?? [] }),
    ],
  });
}

/** 磁盘重载 prev → next(按差异,与各视图套用重载的同一份 documentChanges)时断点行的去向。 */
function reloadLineMapper(prev: string, next: string): (line: number) => number {
  const before = toLf(prev);
  const after = toLf(next);
  const changes = ChangeSet.of(documentChanges(before, after), before.length);
  const startDoc = Text.of(before.split('\n'));
  const doc = Text.of(after.split('\n'));
  return (line) => mapBreakpointLine(startDoc, changes, doc, line);
}

function toLf(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

// perf E5:向随 EditorPanel 静态加载的同步模块注册实现(同步模块不得静态 import 本模块)。
provideDebugDecorationsApplier(setDebugDecorations, reloadLineMapper);
