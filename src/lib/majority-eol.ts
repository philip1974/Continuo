/**
 * 混合换行按多数定行尾(照 VSCode PieceTreeTextBufferBuilder._getEOL):CR 类换行(孤立 CR + CRLF)超过全部换行的一半 → CRLF,
 * 否则 LF(无换行 / 各半也是 LF);VSCode 没有 CR 行尾,只含 CR 的文本是 CRLF。editor-encoding 的 lineEndingStyle 与 text-stats 的
 * 分片扫描共用。BDD: src/__tests__/editor-crlf-line-endings/
 */
export function majorityEol(lf: number, crlf: number, cr: number): '\r\n' | '\n' {
  return cr + crlf > (lf + crlf + cr) / 2 ? '\r\n' : '\n';
}
