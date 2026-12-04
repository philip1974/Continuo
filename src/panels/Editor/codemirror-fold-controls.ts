// 已折叠行的 gutter 元素带 cm-foldClosed:折叠控件平时只在鼠标停在行号栏时显示(VSCode editor.showFoldingControls 默认
// 'mouseover'),已折叠的一直显示(VSCode folding.css 的 .codicon-folding-collapsed)。CodeMirror 的折叠标记 DOM 不区分
// 展开 / 已折叠(只有文字与 title),样式据这个类区分(见 code-editor-theme)。
// 同一行的内容区整行带 cm-foldedLine:VSCode editor.foldingHighlight 默认开,已折叠区域整行画 editor.foldBackground
//(foldingDecorations.ts 的 folded-background,isWholeLine;隐藏行看不见,只剩首行)。
// 行的判定同 CodeMirror foldGutter 的「已折叠」标记:折叠区间起点所在的行。
// BDD: src/__tests__/code-editor-theme/(current-line-fold-controls.spec.ts)
import { RangeSet, StateField, type EditorState } from '@codemirror/state';
import { foldedRanges } from '@codemirror/language';
import { Decoration, EditorView, GutterMarker, gutterLineClass, type DecorationSet } from '@codemirror/view';

const foldClosed = new (class extends GutterMarker {
  override elementClass = 'cm-foldClosed';
})();

const foldedLine = Decoration.line({ class: 'cm-foldedLine' });

interface FoldedLines {
  readonly gutter: RangeSet<GutterMarker>;
  readonly lines: DecorationSet;
}

function build(state: EditorState): FoldedLines {
  // 嵌套折叠时 foldState 的遍历不保证全局按起点有序(分块),收集后排序去重
  const { doc } = state;
  const lines = new Set<number>();
  foldedRanges(state).between(0, doc.length, (from) => void lines.add(doc.lineAt(from).from));
  const sorted = [...lines].sort((a, b) => a - b);
  return {
    gutter: RangeSet.of(sorted.map((line) => foldClosed.range(line))),
    lines: Decoration.set(sorted.map((line) => foldedLine.range(line))),
  };
}

/** 已折叠行:gutter 元素 cm-foldClosed + 内容区整行 cm-foldedLine。 */
export const foldedLineClasses = StateField.define<FoldedLines>({
  create: build,
  update: (value, tr) => (tr.docChanged || foldedRanges(tr.startState) !== foldedRanges(tr.state) ? build(tr.state) : value),
  provide: (field) => [
    gutterLineClass.from(field, (v) => v.gutter),
    EditorView.decorations.from(field, (v) => v.lines),
  ],
});
