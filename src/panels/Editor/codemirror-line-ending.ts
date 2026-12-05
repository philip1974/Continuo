// 更改行尾序列进撤销栈(VSCode TextModel.pushEOL → EditStack.pushEOL:自成一步,撤销 / 重做时切回 / 切到)。
// CodeMirror 文档里换行不分 LF / CRLF(行尾只在 CodeEditor 回写拼接全文时用),行尾改动没有文本修改:派发只带本效果的事务
//(isolateHistory full,自成一步),撤销 / 重做时历史派发反向的效果,CodeEditor 据此切换行尾并把全文写回 store(脏状态随之更新)。
// BDD: src/__tests__/editor-text-encoding/

import { invertedEffects } from '@codemirror/commands';
import { Facet, StateEffect, StateField, type Extension, type Text, type Transaction } from '@codemirror/state';

export type Eol = '\r\n' | '\n';

/**
 * 混合换行(含只含 CR)的原文:VSCode 加载时统一成多数行尾、撤销回到加载版本不算脏。文档回到这份行内容(doc)、且行尾仍是当时的
 * 多数行尾(eol)→ CodeEditor emit 原文本身(value,与 originalContent 逐字节相等,不脏、不改写磁盘);否则按行尾拼接(编辑后统一)。
 * 记在编辑器状态里(而非挂载实例):随视图状态缓存跨切 tab / 重挂、移组保留(VSCode model 不随编辑器切换销毁)。关闭时留存的状态
 * 不带它(只留文档 / 选区 / 折叠 / 撤销历史,见 editor-view-state-cache 的 withoutEditorExtensions):重开时 value 是混合原文且就是
 * 文档各行才按它重新记下。外部重载(挂着的视图与后台缓存的状态)清掉它:撤销重载回到统一行尾的旧行(VSCode 重载是一步编辑)。
 * BDD: src/__tests__/editor-crlf-line-endings/
 */
export interface MixedLineEndingSource {
  readonly doc: Text;
  readonly value: string;
  readonly eol: Eol;
}

/** 记下 / 清掉混合换行原文。 */
export const setMixedLineEndingSource = StateEffect.define<MixedLineEndingSource | null>();

export const mixedLineEndingSource = StateField.define<MixedLineEndingSource | null>({
  create: () => null,
  update: (value, tr) => {
    for (const e of tr.effects) if (e.is(setMixedLineEndingSource)) value = e.value;
    return value;
  },
});

/**
 * 文档当前行尾(取值函数;CodeEditor / 冲突比较按各自的行尾提供,缺省 LF):复制 / 剪切的文本按它拼接行(VSCode getPlainTextToCopy 用
 * 模型 EOL,EndOfLinePreference.TextDefined)。取值函数而非值:行尾随更改行尾序列 / 外部重载变化,不必为它重配置。
 */
export const documentLineBreak = Facet.define<() => Eol, () => Eol>({
  combine: (values) => values[0] ?? (() => '\n'),
});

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
