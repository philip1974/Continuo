// 搜索的拆行(`\r\n` / `\r` / `\n`,同编辑器:CodeMirror 缺省 lineSeparator、VSCode TextModel —— 只用 `\r` 换行的文件
// 行号与编辑器一致)。matchSearchText(workspace-search)、搜索编辑器结果行(search-editor-lines)、大文件流式分块的行数共用。
// 单独成文件:workspace-search 与 search-editor-lines 互相引用会成环。纯函数,无 node 依赖。BDD: src/__tests__/workspace-search/

const LINE_BREAK = /\r\n|\r|\n/g;

/** start 起本行的结尾与下一行起点;没有换行 → [text.length, text.length + 1]。 */
export function searchLineBreakAt(text: string, start: number): [end: number, next: number] {
  LINE_BREAK.lastIndex = start;
  const m = LINE_BREAK.exec(text);
  return m === null ? [text.length, text.length + 1] : [m.index, m.index + m[0].length];
}

/** text 的行数(= 换行数 + 1)。 */
export function countSearchLines(text: string): number {
  let n = 1;
  LINE_BREAK.lastIndex = 0;
  while (LINE_BREAK.exec(text) !== null) n += 1;
  return n;
}
