// BDD: milkdown-table-editing / 粘贴的表题 / 格子有十几万个子节点时不栈溢出(边界审计第 164 轮)
// @vitest-environment jsdom
// BDD: milkdown-table-editing / 粘贴的网页表格里表题或格子有十几万个子节点时,整理表格不抛错(边界审计第 164 轮 A 线)
// 现状:milkdown-paste.ts normalizePastedTables 用 `p.append(...Array.from(caption.childNodes))` /
// `next.append(...Array.from(cell.childNodes))` 把子节点展开成实参;13 万个子节点 → RangeError: Maximum call stack size exceeded,
// transformPastedHTML 抛错,什么都没粘上。
import { describe, expect, it } from 'vitest';
import { normalizePastedTables } from '../../panels/Editor/milkdown-paste';

const kids = 'a<br>'.repeat(65_000); // 13 万个子节点

describe('粘贴表格:表题 / 格子的子节点极多', () => {
  it('表题有 13 万个子节点:不抛错', () => {
    expect(() => normalizePastedTables(`<table><caption>${kids}</caption><tr><th>h</th></tr><tr><td>d</td></tr></table>`)).not.toThrow();
  }, 120_000);
  it('第二行的表头格(要换成 td)有 13 万个子节点:不抛错', () => {
    expect(() => normalizePastedTables(`<table><tr><th>h</th></tr><tr><th>${kids}</th></tr></table>`)).not.toThrow();
  }, 120_000);
});
