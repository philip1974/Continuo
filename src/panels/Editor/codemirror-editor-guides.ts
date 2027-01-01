// 代码编辑器(含 Markdown 源码模式)的缩进参考线与光标处单词的其它出现处高亮(对齐 VSCode)。
//
// - 缩进参考线(VSCode editor.guides.indentation 默认开、editor.guides.highlightActiveIndentation 默认开):每一级缩进画一条
//   1px 竖线,光标所在块的那一条高亮。级宽 = 文档缩进单位(indentUnit / tabSize,打开时按内容推断,见 editor-indentation),
//   tab 按 tabSize 折算列。每行条数按 VSCode getLinesIndentGuides:有内容的行 ⌈缩进列 ÷ 级宽⌉(5 列的 ` * doc` 两条);空白行
//   按上下最近的内容行(_getIndentLevelForWhitespaceLine):文件头 / 尾为 0,上浅于下 → 1 + ⌊上 ÷ 级宽⌋,相等 → ⌈下 ÷ 级宽⌉,
//   上深于下 → offSide 语言(Python / YAML …,见 vscode-language-config)⌈下 ÷ 级宽⌉、其它 1 + ⌊下 ÷ 级宽⌋。
//   只为可见行生成行装饰(大文件不随行数变慢)。当前块高亮与绘制(行 ::before 的重复渐变)沿用 @replit/codemirror-indentation-markers
//   (库的级数按 ⌊列 ÷ 级宽⌋、空行沿用上一行,且不可配置,故移植进来换掉级数计算)。颜色取 --md-indent-guide /
//   --md-indent-guide-active(VSCode editorIndentGuide.background1 / activeBackground1)。竖线落在该级缩进列的左边缘(VSCode
//   indentGuides:left = 缩进列 × 空格宽):渐变按「行左 + 0.5ch」起画,CodeMirror 行左内边距是 6px,伪元素起点取 6px − 0.5ch,
//   与字号无关地对齐到列边缘。
//   条数规则 Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
//   src/vs/editor/common/model/guidesTextModelPart.ts(getLinesIndentGuides、_getIndentLevelForWhitespaceLine)。
//   当前块与绘制 Ported from replit/codemirror-indentation-markers (MIT, © Replit; see LICENSE-3RD-PARTY.md):
//   src/map.ts(findAndSetActiveLines)、src/index.ts(makeBackgroundCSS、createGradient、IndentMarkersClass、indentTheme)。
// - 光标处单词的其它出现处(VSCode editor.occurrencesHighlight 默认 singleFile;无语言服务时 wordHighlighter 用
//   TextualDocumentHighlightProvider 兜底:光标处单词,区分大小写、全词匹配,含光标处那一个):selectionMatchHighlight 的
//   highlightWordAroundCursor(替代 CodeMirror highlightSelectionMatches,按原文匹配,见 codemirror-selection-match)—— 同样区分
//   大小写、按单词边界匹配,只扫可见范围,多光标时不高亮。与 codeEditorBasicSetup 里的「有选区时高亮相同文本」是同一个插件(配置按
//   「或」合并),这里只是打开无选区时的单词高亮。
// BDD: src/__tests__/editor-indent-guides/、src/__tests__/editor-occurrences-highlight/

import { getIndentUnit } from '@codemirror/language';
import { RangeSetBuilder, type EditorState, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { indentLevel, isOffSide } from './codemirror-language-config';
import { selectionMatchHighlight } from './codemirror-selection-match';

/** VSCode _getIndentLevelForWhitespaceLine:空白行的条数(上 / 下 = 最近内容行的缩进列,-1 = 到了文件头 / 尾)。 */
function whitespaceLineGuides(offSide: boolean, above: number, below: number, indentSize: number): number {
  if (above === -1 || below === -1) return 0;
  if (above < below) return 1 + Math.floor(above / indentSize);
  if (above === below) return Math.ceil(below / indentSize);
  return offSide ? Math.ceil(below / indentSize) : 1 + Math.floor(below / indentSize);
}

/** 空白行向上 / 向下找最近的有内容行,最多找这么多行(几百万行连续空行的文档里否则每次滚动 / 按键都扫到文档尽头,≥ 1 秒);找不到按没有处理。 */
export const GUIDE_BLANK_SCAN_MAX_LINES = 10_000;

/** VSCode getLinesIndentGuides:start..end 行(1 起)各行的参考线条数。 */
export function linesIndentGuides(
  doc: Text,
  start: number,
  end: number,
  tabSize: number,
  indentSize: number,
  offSide: boolean,
): number[] {
  const result: number[] = [];
  let aboveLine = -2; // -2 = 尚未查找
  let aboveIndent = -1;
  let belowLine = -2;
  let belowIndent = -1;
  for (let n = start; n <= end; n++) {
    const indent = indentLevel(doc.line(n).text, tabSize);
    if (indent >= 0) {
      aboveLine = n;
      aboveIndent = indent;
      result.push(Math.ceil(indent / indentSize));
      continue;
    }
    if (aboveLine === -2) {
      aboveLine = -1;
      aboveIndent = -1;
      for (let k = n - 1, stop = Math.max(1, n - GUIDE_BLANK_SCAN_MAX_LINES); k >= stop; k--) {
        const i = indentLevel(doc.line(k).text, tabSize);
        if (i >= 0) {
          aboveLine = k;
          aboveIndent = i;
          break;
        }
      }
    }
    if (belowLine !== -1 && (belowLine === -2 || belowLine < n)) {
      belowLine = -1;
      belowIndent = -1;
      for (let k = n + 1, stop = Math.min(doc.lines, n + GUIDE_BLANK_SCAN_MAX_LINES); k <= stop; k++) {
        const i = indentLevel(doc.line(k).text, tabSize);
        if (i >= 0) {
          belowLine = k;
          belowIndent = i;
          break;
        }
      }
    }
    result.push(whitespaceLineGuides(offSide, aboveIndent, belowIndent, indentSize));
  }
  return result;
}

interface GuideEntry {
  readonly level: number;
  active?: number;
}

/** 可见行(1 起行号)→ 条数;按可见范围逐段计算(折叠把可见范围分段)。 */
function visibleGuides(view: EditorView, state: EditorState, unitWidth: number): Map<number, GuideEntry> {
  const map = new Map<number, GuideEntry>();
  const offSide = isOffSide(state);
  for (const { from, to } of view.visibleRanges) {
    const start = state.doc.lineAt(from).number;
    const end = state.doc.lineAt(to).number;
    const levels = linesIndentGuides(state.doc, start, end, state.tabSize, unitWidth, offSide);
    for (let n = start; n <= end; n++) if (!map.has(n)) map.set(n, { level: levels[n - start]! });
  }
  return map;
}

/** 当前块向上 / 向下延伸的上限(VSCode getActiveIndentGuide)。 */
const ACTIVE_GUIDE_SCAN_MAX_LINES = 50_000;

/**
 * 库 findAndSetActiveLines:光标所在块(块首 / 块尾行取块内那一级)向上下延伸到更浅的行为止,标记该级为高亮。级数按文档算(折叠里的
 * 行不在可见范围里也照样算,VSCode 用未折叠的模型):光标在折叠起来的块首行上,当前块是被折起的块体,看得见的行都不高亮。
 */
function setActiveBlock(map: Map<number, GuideEntry>, state: EditorState, unitWidth: number): void {
  const { doc } = state;
  const offSide = isOffSide(state);
  const cursorLine = doc.lineAt(state.selection.main.head).number;
  // 折叠里的行:用到时按走的方向成段算,每段长度翻倍(linesIndentGuides 对段首尾的空行要向外找非空行:逐行 / 固定小段单独算在大折叠
  // 里是平方级;一次算整段又让「走一步就停」的情形也读完整个折叠)。总读行数与走过的行数同阶,另加每段至多一次的空行外扫。
  const hidden = new Map<number, number>();
  let chunk = 64;
  const levelAt = (n: number): number => {
    const known = map.get(n)?.level ?? hidden.get(n);
    if (known !== undefined) return known;
    const down = n >= cursorLine;
    const from = down ? n : Math.max(1, n - chunk + 1);
    const to = down ? Math.min(doc.lines, n + chunk - 1) : n;
    chunk *= 2;
    linesIndentGuides(doc, from, to, state.tabSize, unitWidth, offSide).forEach((l, i) => {
      if (!map.has(from + i)) hidden.set(from + i, l);
    });
    return hidden.get(n) ?? map.get(n)!.level;
  };
  const lineNo = cursorLine;
  if (!map.has(lineNo)) return;
  let currentNo = lineNo;
  let level = levelAt(lineNo);
  // 块首 / 块尾:下一行(否则上一行)恰好深一级 → 取那一块(VSCode getActiveIndentGuide;深两级以上不换,按本行级数延伸)
  if (lineNo < doc.lines && levelAt(lineNo + 1) === level + 1) {
    currentNo += 1;
    level += 1;
  } else if (lineNo > 1 && levelAt(lineNo - 1) === level + 1) {
    currentNo -= 1;
    level += 1;
  }
  if (level === 0) return;
  // 只标可见行(map 按行号递增插入);不可见的行(折叠里)照样参与延伸判断,但不标
  const lines = [...map.keys()];
  const mark = (n: number): void => {
    const e = map.get(n);
    if (e) e.active = level;
  };
  mark(currentNo);
  // 离光标超过 ACTIVE_GUIDE_SCAN_MAX_LINES 行就停(VSCode getActiveIndentGuide 的 distance > 50000,按模型行算,折叠里的行也计入)
  const top = Math.max(lines[0]!, lineNo - ACTIVE_GUIDE_SCAN_MAX_LINES);
  const bottom = Math.min(lines[lines.length - 1]!, lineNo + ACTIVE_GUIDE_SCAN_MAX_LINES);
  for (let n = currentNo - 1; n >= top; n--) {
    if (levelAt(n) < level) break;
    mark(n);
  }
  for (let n = currentNo + 1; n <= bottom; n++) {
    if (levelAt(n) < level) break;
    mark(n);
  }
}

function gradient(color: string, indentWidth: number, startColumn: number, columns: number): string {
  // 背景宽减 1px:去掉像素取整带来的残影(库原样)
  return (
    `repeating-linear-gradient(to right, var(${color}) 0 1px, transparent 1px ${indentWidth}ch) ` +
    `${startColumn * indentWidth}.5ch/calc(${indentWidth * columns}ch - 1px) no-repeat`
  );
}

function backgroundCSS({ level, active }: GuideEntry, indentWidth: number): string {
  if (active === undefined) return gradient('--indent-marker-bg-color', indentWidth, 0, level);
  const layers: string[] = [];
  if (active - 1 > 0) layers.push(gradient('--indent-marker-bg-color', indentWidth, 0, active - 1));
  layers.push(gradient('--indent-marker-active-bg-color', indentWidth, active - 1, 1));
  if (active !== level) layers.push(gradient('--indent-marker-bg-color', indentWidth, active, level - active));
  return layers.join(',');
}

const indentGuidesPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    private unitWidth: number;
    private lineNumber: number;
    private offSide: boolean;
    constructor(readonly view: EditorView) {
      this.unitWidth = getIndentUnit(view.state);
      this.lineNumber = view.state.doc.lineAt(view.state.selection.main.head).number;
      this.offSide = isOffSide(view.state);
      this.decorations = this.build(view.state);
    }
    update(u: ViewUpdate): void {
      const unitWidth = getIndentUnit(u.state);
      const lineNumber = u.state.doc.lineAt(u.state.selection.main.head).number;
      const offSide = isOffSide(u.state);
      const changed =
        u.docChanged ||
        u.viewportChanged ||
        unitWidth !== this.unitWidth ||
        lineNumber !== this.lineNumber ||
        offSide !== this.offSide ||
        u.state.tabSize !== u.startState.tabSize;
      this.unitWidth = unitWidth;
      this.lineNumber = lineNumber;
      this.offSide = offSide;
      if (changed) this.decorations = this.build(u.state);
    }
    build(state: EditorState): DecorationSet {
      const map = visibleGuides(this.view, state, this.unitWidth);
      setActiveBlock(map, state, this.unitWidth);
      const builder = new RangeSetBuilder<Decoration>();
      for (const [n, entry] of map) {
        if (!entry.level) continue;
        const from = state.doc.line(n).from;
        builder.add(
          from,
          from,
          Decoration.line({
            class: 'cm-indent-markers',
            attributes: { style: `--indent-markers: ${backgroundCSS(entry, this.unitWidth)}` },
          }),
        );
      }
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

const GUIDE = 'var(--md-indent-guide)';
const ACTIVE_GUIDE = 'var(--md-indent-guide-active)';

/** 缩进参考线(含当前块高亮)。 */
export const indentGuides: Extension = [
  EditorView.baseTheme({
    '&': {
      '--indent-marker-bg-color': GUIDE,
      '--indent-marker-active-bg-color': ACTIVE_GUIDE,
    },
    '.cm-line': { position: 'relative' },
    // 伪元素画竖线,行自己的背景(当前行 / 选区)不受影响
    '.cm-indent-markers::before': {
      content: '""',
      position: 'absolute',
      top: 0,
      left: 'calc(6px - 0.5ch)',
      right: 0,
      bottom: 0,
      background: 'var(--indent-markers)',
      pointerEvents: 'none',
      zIndex: '-1',
    },
  }),
  indentGuidesPlugin,
];

/** 无选区时高亮光标处单词的其它出现处。 */
export const wordOccurrencesHighlight: Extension = selectionMatchHighlight({ highlightWordAroundCursor: true });

export interface EditorGuidesOptions {
  /** editor.guides.indentation */
  readonly indentation: boolean;
  /** editor.occurrencesHighlight ≠ off */
  readonly occurrences: boolean;
}

/** 按设置组合(Compartment 里热切)。 */
export function editorGuides(opts: EditorGuidesOptions): Extension {
  return [opts.indentation ? indentGuides : [], opts.occurrences ? wordOccurrencesHighlight : []];
}
