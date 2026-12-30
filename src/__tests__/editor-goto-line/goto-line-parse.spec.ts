// BDD: editor-goto-line 第 3 条 —— `:` 查询解析与夹取。见同目录 README。
import { describe, expect, it } from 'vitest';
import { Text } from '@codemirror/state';
import { clampGotoLine, isGotoLineQuery, parseGotoLineQuery, textGotoLineDoc } from '../../plugins/quick-open/goto-line';
import { lineColumnPosition } from '../../panels/Editor/scrollToLine';

const doc = (lengths: readonly number[]) => ({ lines: lengths.length, line: (n: number) => ({ length: lengths[n - 1]! }) });

describe('解析 `:` 查询', () => {
  it('以 `:` 开头才是转到行模式', () => {
    expect(isGotoLineQuery(':')).toBe(true);
    expect(isGotoLineQuery(':12')).toBe(true);
    expect(isGotoLineQuery('a:12')).toBe(false);
    expect(isGotoLineQuery('')).toBe(false);
  });

  it('`:N` / `:N:C`,也认 `N,C` / `N#C`,两侧空白忽略', () => {
    expect(parseGotoLineQuery(':300')).toEqual({ line: 300 });
    expect(parseGotoLineQuery(':12:5')).toEqual({ line: 12, column: 5 });
    expect(parseGotoLineQuery(':12,5')).toEqual({ line: 12, column: 5 });
    expect(parseGotoLineQuery(':12#5')).toEqual({ line: 12, column: 5 });
    expect(parseGotoLineQuery(':  7 ')).toEqual({ line: 7 });
    expect(parseGotoLineQuery(':-1')).toEqual({ line: -1 });
  });

  // 行 0 照样跳(夹到第 1 行;边界审计第 338 轮按 VSCode 1.108+ parsePosition,此前 → null)
  it('只有 `:` / 没有数字 → null(不跳);行为 0 照样解析', () => {
    expect(parseGotoLineQuery(':')).toBeNull();
    expect(parseGotoLineQuery(':abc')).toBeNull();
    expect(parseGotoLineQuery(':0')).toEqual({ line: 0 });
    expect(parseGotoLineQuery('12')).toBeNull();
  });
});

describe('夹到文档范围内', () => {
  const d = doc([10, 3, 0, 8]);
  it('越界行号 → 最后一行;负数从末尾数(-1 = 最后一行),过头夹到第 1 行', () => {
    expect(clampGotoLine({ line: 300 }, d)).toEqual({ line: 4 });
    expect(clampGotoLine({ line: -1 }, d)).toEqual({ line: 4 });
    expect(clampGotoLine({ line: -2 }, d)).toEqual({ line: 3 });
    expect(clampGotoLine({ line: -99 }, d)).toEqual({ line: 1 });
  });

  it('列超出行长 → 行尾(行长 + 1);列 < 1 视为未给', () => {
    expect(clampGotoLine({ line: 2, column: 99 }, d)).toEqual({ line: 2, column: 4 });
    expect(clampGotoLine({ line: 1, column: 5 }, d)).toEqual({ line: 1, column: 5 });
    expect(clampGotoLine({ line: 1, column: 0 }, d)).toEqual({ line: 1 });
    expect(clampGotoLine({ line: 1, column: -3 }, d)).toEqual({ line: 1 });
  });

  it('列落在代理对(emoji)中间 → 退到它之前(VSCode validatePosition),之后输入不拆出孤立代理', () => {
    const t = textGotoLineDoc('😀abc\nx');
    expect(clampGotoLine({ line: 1, column: 2 }, t)).toEqual({ line: 1, column: 1 });
    expect(clampGotoLine({ line: 1, column: 3 }, t)).toEqual({ line: 1, column: 3 });
    expect(clampGotoLine({ line: 1, column: 1 }, t)).toEqual({ line: 1, column: 1 });
  });

  // 不经夹取的入口(终端链接 file:1:2、Markdown #L1,2、插件 editor.openFile)都经 lineColumnPosition 落光标
  it('lineColumnPosition:列落在代理对中间 → 退到它之前', () => {
    const d = Text.of(['😀x', 'a😀']);
    expect(lineColumnPosition(d, 1, 2)).toBe(0);
    expect(lineColumnPosition(d, 1, 3)).toBe(2);
    expect(lineColumnPosition(d, 2, 3)).toBe(d.line(2).from + 1);
    expect(lineColumnPosition(d, 2, 99)).toBe(d.length);
  });
});
