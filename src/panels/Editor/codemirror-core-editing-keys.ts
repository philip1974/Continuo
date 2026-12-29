// VSCode 核心编辑命令里 CodeMirror 原版键表与之不同的几个键(代码编辑器与 Markdown 代码块共用):
// - mac ⌃O(VSCode lineBreakInsert;CodeMirror Emacs 键表 splitLine 只插裸换行):同回车一样插入换行并自动缩进(`{|}` 之间展开成
//   三行),光标留在原处(VSCode EnterOperation.lineBreakInsert = _enter(keepPosition = true))。一步撤销。
// - 向左删除(VSCode deleteLeft:⌫,另有 ⇧⌫,mac 另有 ⌃H / ⌃⌫):四个键同一处理 —— 光标在自动补上的括号 / 引号对之间成对删除
//  (deleteBracketPair,经 closeBrackets 补丁只认自动补上的),否则删左边一个字符。CodeMirror 只给 ⌫ 挂成对删除,⇧⌫ / ⌃H
//   是 deleteCharBackward,mac ⌃⌫ 无绑定走浏览器原生删除。
// 刻意差异:⌃O 复用 CodeMirror insertNewlineAndIndent(Continuo 回车),光标前只有空白时同回车把这些空白删掉(VSCode 保留),
// 光标落在行首;Markdown 文件里不续写列表标记(insertNewlineAndIndent 不续写,VSCode 核心 lineBreakInsert 亦不经 Markdown 扩展)。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/browser/coreCommands.ts(LineBreakInsert / DeleteLeft 的键位)、src/vs/editor/common/cursor/cursorTypeEditOperations.ts
//(EnterOperation.lineBreakInsert)。
// BDD: src/__tests__/editor-auto-closing/、src/__tests__/editor-text-commands/

import { EditorSelection, Prec, type Extension } from '@codemirror/state';
import { keymap, type Command } from '@codemirror/view';
import { deleteCharBackward, insertNewlineAndIndent } from '@codemirror/commands';
import { deleteBracketPair } from '@codemirror/autocomplete';

/** mac ⌃O(VSCode lineBreakInsert):同回车插入换行 + 缩进,各光标留在原选区起点。 */
export const lineBreakInsert: Command = (view) => {
  const { state } = view;
  return insertNewlineAndIndent({
    state,
    dispatch: (tr) => {
      // 光标前 / 后的空白连同换行被替换(改动包住光标)→ 落在替换处(原行)的换行前;mapPos -1 会落到插入内容末尾(下一行)。
      // 同一段空白里的几个光标的改动并成一处:第 k 个光标落在插入内容第 k 个换行前(各占一行,不合并)
      const replaced: { fromA: number; toA: number; fromB: number; text: string; used: number }[] = [];
      tr.changes.iterChanges((fromA, toA, fromB, _toB, text) => {
        if (fromA < toA) replaced.push({ fromA, toA, fromB, text: text.toString(), used: 0 });
      });
      const keep = (pos: number): number => {
        const c = replaced.find((x) => x.fromA <= pos && pos <= x.toA);
        if (!c) return tr.changes.mapPos(pos, -1);
        let nl = -1;
        for (let k = 0; k <= c.used; k++) {
          nl = c.text.indexOf('\n', nl + 1);
          if (nl < 0) break;
        }
        c.used++;
        return c.fromB + (nl < 0 ? c.text.length : nl);
      };
      const selection = EditorSelection.create(
        state.selection.ranges.map((r) => EditorSelection.cursor(keep(r.from))),
        state.selection.mainIndex,
      );
      view.dispatch(state.update({ changes: tr.changes, selection, scrollIntoView: true, userEvent: 'input' }));
    },
  });
};

/** VSCode deleteLeft:自动补上的括号对之间成对删除,否则删左边一个字符。 */
export const deleteLeft: Command = (view) => deleteBracketPair(view) || deleteCharBackward(view);

/** ⇧⌫、mac ⌃H / ⌃⌫ 同 ⌫;mac ⌃O lineBreakInsert(代码编辑器 basicSetup 与 markdownCodeBlockTheme 挂上)。 */
export const coreEditingKeys: Extension = Prec.high(
  keymap.of([
    { key: 'Shift-Backspace', run: deleteLeft },
    { mac: 'Ctrl-h', run: deleteLeft },
    { mac: 'Ctrl-Backspace', run: deleteLeft },
    { mac: 'Ctrl-o', run: lineBreakInsert },
  ]),
);
