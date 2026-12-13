// 当前行号只标主光标所在行(VSCode lineNumbers.ts:onCursorStateChanged 只取 e.selections[0] 的位置,多光标时只有主光标行的行号
// 高亮)。替换 basicSetup 的 highlightActiveLineGutter()(它给每个光标所在行都加 cm-activeLineGutter);内容区当前行底色仍按所有光标
//(highlightActiveLine 不动,VSCode currentLineHighlight 同样按所有光标画)。
// Ported from codemirror/view (MIT, © Marijn Haverbeke and others; see LICENSE-3RD-PARTY.md): src/gutter.ts 的
// activeLineGutterMarker / activeLineGutterHighlighter,改为只取 state.selection.main。
// BDD: src/__tests__/code-editor-theme/(current-line-fold-controls.spec.ts)
import { RangeSet } from '@codemirror/state';
import { GutterMarker, gutterLineClass, highlightActiveLineGutter } from '@codemirror/view';
import type { Extension } from '@codemirror/state';

const activeLineGutterMarker = new (class extends GutterMarker {
  override elementClass = 'cm-activeLineGutter';
})();

/** 主光标所在行的 gutter 元素带 cm-activeLineGutter。 */
export const mainCursorLineGutter: Extension = gutterLineClass.compute(['selection'], (state) =>
  RangeSet.of([activeLineGutterMarker.range(state.doc.lineAt(state.selection.main.head).from)]),
);

/** 是否 basicSetup 里的 highlightActiveLineGutter()(它返回同一个模块常量)。 */
export function isCodeMirrorActiveLineGutter(ext: Extension): boolean {
  return ext === highlightActiveLineGutter();
}
