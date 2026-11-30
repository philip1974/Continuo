// 更改行尾序列进撤销栈(VSCode TextModel.pushEOL → EditStack.pushEOL:自成一步,撤销 / 重做时切回 / 切到)。
// CodeMirror 文档里换行不分 LF / CRLF(行尾只在 CodeEditor 回写拼接全文时用),行尾改动没有文本修改:派发只带本效果的事务
//(isolateHistory full,自成一步),撤销 / 重做时历史派发反向的效果,CodeEditor 据此切换行尾并把全文写回 store(脏状态随之更新)。
// BDD: src/__tests__/editor-text-encoding/

import { invertedEffects } from '@codemirror/commands';
import { StateEffect, type Extension, type Transaction } from '@codemirror/state';

export type Eol = '\r\n' | '\n';

/** 行尾从 from 改成 to。 */
export const lineEndingChange = StateEffect.define<{ from: Eol; to: Eol }>();

/** 撤销 / 重做行尾改动(记入历史的反向效果)。 */
export const lineEndingUndo: Extension = invertedEffects.of((tr) =>
  tr.effects.flatMap((e) => (e.is(lineEndingChange) ? [lineEndingChange.of({ from: e.value.to, to: e.value.from })] : [])),
);

/** 这批事务改成的行尾(最后一个行尾改动;没有 → null)。 */
export function lineEndingChangedTo(transactions: readonly Transaction[]): Eol | null {
  let eol: Eol | null = null;
  for (const tr of transactions) for (const e of tr.effects) if (e.is(lineEndingChange)) eol = e.value.to;
  return eol;
}
