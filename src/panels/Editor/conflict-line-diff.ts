// 保存冲突差异:先按行、再在改动块里按字符(同 VSCode 差异编辑器 DefaultLinesDiffComputer:行级差异 + 块内字符级细化)。
// @codemirror/merge 默认整篇按字符比较,较短一侧超过 scanLimit 换算的长度就退回粗略匹配 / 整段算一处:几十 KB 的文件只改了分散
// 几行也并成一个横跨几百行的大块;末行无换行、另一侧在后面追加行时没改的末行也被吞进块里。BDD: src/__tests__/editor-save-conflict-compare/

import { Change, diff, type DiffConfig } from '@codemirror/merge';

/** 不同行内容多于这么多(单个 UTF-16 码元能表示的、避开代理区的符号数)→ 不按行,整篇按字符(原行为)。 */
const MAX_DISTINCT_LINES = 0xffff - 0x800;

/** 行级差异的时间预算(毫秒)。 */
const LINE_DIFF_BUDGET_MS = 100;

function symbol(id: number): string {
  // 跳过代理区(0xD800-0xDFFF):@codemirror/merge 的 diff 不在代理对中间切分,孤立的代理码元会干扰
  return String.fromCharCode(id < 0xd800 ? id : id + 0x800);
}

/** 每行(含行尾的 \n;末行补一个虚拟 \n)的起点;最后一项 = 补上虚拟 \n 后的总长。 */
function lineStarts(lines: readonly string[]): number[] {
  const starts = [0];
  for (const l of lines) starts.push(starts[starts.length - 1]! + l.length + 1);
  return starts;
}

/**
 * 按行再按字符的差异(DiffConfig.override)。inner:块内字符级差异与回退时用的配置(scanLimit / timeout)。
 * 两侧都看作「每行以 \n 结尾」(末行补虚拟 \n),行级块的字符范围恰是整行拼接;碰到文末的块去掉 / 挪开那个虚拟 \n。
 */
export function lineFirstDiff(a: string, b: string, inner: Omit<DiffConfig, 'override'>): readonly Change[] {
  const linesA = a.split('\n');
  const linesB = b.split('\n');
  const ids = new Map<string, string>();
  const encode = (lines: readonly string[]): string | null => {
    let out = '';
    for (const l of lines) {
      let s = ids.get(l);
      if (s === undefined) {
        if (ids.size >= MAX_DISTINCT_LINES) return null;
        s = symbol(ids.size);
        ids.set(l, s);
      }
      out += s;
    }
    return out;
  };
  const symA = encode(linesA);
  const symB = symA === null ? null : encode(linesB);
  if (symA === null || symB === null) return diff(a, b, inner);
  const startsA = lineStarts(linesA);
  const startsB = lineStarts(linesB);
  const endA = startsA[linesA.length]!; // = a.length + 1(含虚拟 \n)
  const endB = startsB[linesB.length]!;
  // 行级差异超出预算(改动行很多:Myers 要跑到超时再退回粗略匹配)→ 整篇按字符(原行为,这种输入只要几毫秒)。编辑时
  // @codemirror/merge 对受影响的块再调本函数,块很大时每次按键都会重跑:此前每键卡到 1 秒超时
  const started = Date.now();
  const blocks = diff(symA, symB, { timeout: LINE_DIFF_BUDGET_MS });
  if (Date.now() - started >= LINE_DIFF_BUDGET_MS) return diff(a, b, inner);
  const out: Change[] = [];
  for (const block of blocks) {
    let fromA = startsA[block.fromA]!;
    let toA = startsA[block.toA]!;
    let fromB = startsB[block.fromB]!;
    let toB = startsB[block.toB]!;
    // 块在文末(两侧都到末尾:块后再无相同行):末尾的虚拟 \n 两侧共有。一侧为空 → 该侧位置在虚拟 \n 之后,整块前移一位
    //(「行\n」挪成「\n行」,前一行的真实 \n 补上);两侧都非空 → 两侧都去掉它
    if (toA === endA && toB === endB) {
      if (fromA === toA || fromB === toB) {
        fromA -= 1;
        toA -= 1;
        fromB -= 1;
        toB -= 1;
      } else {
        toA -= 1;
        toB -= 1;
      }
    }
    for (const c of diff(a.slice(fromA, toA), b.slice(fromB, toB), inner))
      out.push(new Change(c.fromA + fromA, c.toA + fromA, c.fromB + fromB, c.toB + fromB));
  }
  return out;
}
