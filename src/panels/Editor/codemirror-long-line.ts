// 超长行保护(VSCode editor.maxTokenizationLineLength 默认 20000:达到此长度的行不分词、不着色)。
// CodeMirror 的 Lezer 解析不按行进行,做不到只跳过那一行 —— 文档含超长行时整篇不挂语法解析(CodeEditor 的语言 Compartment 换成
// 纯文本,保留注释符等语言配置)。6MB 单行 minified JS 每键 ~45ms 全在解析上(同内容纯文本 ~2ms)。
// 超长行的位置随编辑增量维护(只看本次改动触及的行与已知长行),不每键扫全文。BDD: src/__tests__/code-editor-language/
import { StateField, type EditorState, type Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/** 长度达到此值的行不分词(VSCode editor.maxTokenizationLineLength 默认 20000)。 */
export const MAX_TOKENIZATION_LINE_LENGTH = 20000;

/** 字符串里是否有一行(不含换行符;LF / CRLF / CR 都算换行)达到上限。打开时尚无 EditorState 用它。 */
export function textHasLongLine(text: string): boolean {
  if (text.length < MAX_TOKENIZATION_LINE_LENGTH) return false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 10 && c !== 13) continue;
    if (i - start >= MAX_TOKENIZATION_LINE_LENGTH) return true;
    start = i + 1;
  }
  return text.length - start >= MAX_TOKENIZATION_LINE_LENGTH;
}

function longLinesOf(doc: Text): number[] {
  const out: number[] = [];
  if (doc.length < MAX_TOKENIZATION_LINE_LENGTH) return out;
  let pos = 0;
  for (const iter = doc.iterLines(); !iter.next().done; ) {
    if (iter.value.length >= MAX_TOKENIZATION_LINE_LENGTH) out.push(pos);
    pos += iter.value.length + 1;
  }
  return out;
}

/** 超长行的行首位置(升序)。 */
export const longLineStarts = StateField.define<readonly number[]>({
  create: (state) => longLinesOf(state.doc),
  update(starts, tr) {
    if (!tr.docChanged) return starts;
    const doc = tr.state.doc;
    const found = new Set<number>();
    const check = (pos: number): number => {
      const line = doc.lineAt(pos);
      if (line.length >= MAX_TOKENIZATION_LINE_LENGTH) found.add(line.from);
      return line.to;
    };
    for (const p of starts) check(tr.changes.mapPos(p));
    tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
      for (let pos = fromB; ; pos++) {
        pos = check(pos);
        if (pos >= toB) break;
      }
    });
    if (found.size === 0 && starts.length === 0) return starts;
    return [...found].sort((a, b) => a - b);
  },
});

/** 文档是否含超长行(未装 longLineStarts 时为 false)。 */
export const hasLongLine = (state: EditorState): boolean => (state.field(longLineStarts, false)?.length ?? 0) > 0;

/** 有无超长行变化时回调(在视图更新之后;回调里要派发须延后)。 */
export const onLongLineChange = (cb: (view: EditorView) => void) =>
  EditorView.updateListener.of((u) => {
    if (u.docChanged && hasLongLine(u.startState) !== hasLongLine(u.state)) cb(u.view);
  });
