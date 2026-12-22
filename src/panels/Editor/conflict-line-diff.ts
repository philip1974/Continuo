// 保存冲突差异:先按行、再在改动块里按字符(同 VSCode 差异编辑器 DefaultLinesDiffComputer:行级差异 + 块内字符级细化)。
// @codemirror/merge 默认整篇按字符比较,较短一侧超过 scanLimit 换算的长度就退回粗略匹配 / 整段算一处:几十 KB 的文件只改了分散
// 几行也并成一个横跨几百行的大块;末行无换行、另一侧在后面追加行时没改的末行也被吞进块里。BDD: src/__tests__/editor-save-conflict-compare/

import { Change, diff, type DiffConfig } from '@codemirror/merge';

/** 不同行内容多于这么多(单个 UTF-16 码元能表示的、避开代理区的符号数)→ 不按行,整篇按字符(原行为)。 */
const MAX_DISTINCT_LINES = 0xffff - 0x800;

/** 行级差异的时间预算(毫秒)。 */
const LINE_DIFF_BUDGET_MS = 100;
/** 先整篇按行 Myers 的预算(毫秒);超出改走锚点切段。 */
const MYERS_FIRST_BUDGET_MS = 30;
/** 两侧行数合计超过这么多不先整篇 Myers(实测两万行以内超时后的粗略匹配也在几十毫秒内,五万行要 1 秒多)。 */
const MYERS_FIRST_MAX_LINES = 20000;
/** 更大的文件:编辑距离 D 满足 D ×(两侧行数和)不超过它时仍整篇 Myers(O(N·D),几毫秒),先用 editDistanceWithin 量一下。 */
const LARGE_MYERS_WORK = 4_000_000;

/**
 * a、b 的编辑距离(只计插入 / 删除)是否不超过 maxD:Myers 贪心前向扫描(O((N+M)·maxD) 时间、O(maxD) 内存),不记路径。
 * 用来判断整篇 Myers 是否便宜:超了就不调 diff,免得它跑到时限后转粗略匹配(重复行多时它自己要 1 秒多)。
 */
function editDistanceWithin(a: string, b: string, maxD: number): boolean {
  const n = a.length;
  const m = b.length;
  if (Math.abs(n - m) > maxD) return false;
  const off = maxD + 1;
  const v = new Int32Array(2 * maxD + 3);
  for (let d = 0; d <= maxD; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!) ? v[off + k + 1]! : v[off + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a.charCodeAt(x) === b.charCodeAt(y)) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) return true;
    }
  }
  return false;
}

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

type Block = { fromA: number; toA: number; fromB: number; toB: number };

/**
 * 行符号串的差异:两侧各只出现一次的符号按位置取最长递增子序列作锚点(同 git diff --patience),只在锚点之间做 Myers。
 * 改动分散的大文件整篇 Myers 要几百毫秒到几秒(O(N·D)),按锚点切开后每段都很短。超过 deadline → null。
 */
function anchoredDiff(a: string, b: string, deadline: number): Block[] | null {
  const countA = new Uint32Array(0x10000);
  const countB = new Uint32Array(0x10000);
  const posB = new Int32Array(0x10000);
  for (let i = 0; i < a.length; i++) countA[a.charCodeAt(i)]! += 1;
  for (let j = 0; j < b.length; j++) {
    const c = b.charCodeAt(j);
    countB[c]! += 1;
    posB[c] = j;
  }
  // 唯一行按 A 中的顺序,取 B 中位置的最长递增子序列(耐心排序 O(n log n))
  const pairs: [number, number][] = [];
  for (let i = 0; i < a.length; i++) {
    const c = a.charCodeAt(i);
    if (countA[c] === 1 && countB[c] === 1) pairs.push([i, posB[c]!]);
  }
  const tails: number[] = []; // tails[k] = 长为 k+1 的递增子序列末项在 pairs 里的下标
  const prev = new Int32Array(pairs.length).fill(-1);
  for (let k = 0; k < pairs.length; k++) {
    const j = pairs[k]![1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]!]![1] < j) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[k] = tails[lo - 1]!;
    tails[lo] = k;
  }
  const anchors: [number, number][] = [];
  for (let k = tails.length ? tails[tails.length - 1]! : -1; k >= 0; k = prev[k]!) anchors.push(pairs[k]!);
  anchors.reverse();
  anchors.push([a.length, b.length]);
  const out: Block[] = [];
  let pa = 0;
  let pb = 0;
  for (const [i, j] of anchors) {
    if (i === pa || j === pb || (i - pa === 1 && j - pb === 1)) {
      // 一侧为空 / 两侧各一行:不必跑 Myers(改动分散时绝大多数间隙是这种,上万次调用的开销会吃掉预算)
      if ((i > pa || j > pb) && !(i - pa === 1 && j - pb === 1 && a.charCodeAt(pa) === b.charCodeAt(pb)))
        out.push({ fromA: pa, toA: i, fromB: pb, toB: j });
    } else {
      const timeout = deadline - Date.now();
      if (timeout <= 0) return null;
      for (const c of diff(a.slice(pa, i), b.slice(pb, j), { timeout }))
        out.push({ fromA: c.fromA + pa, toA: c.toA + pa, fromB: c.fromB + pb, toB: c.toB + pb });
      if (Date.now() >= deadline) return null;
    }
    pa = i + 1;
    pb = j + 1;
  }
  return out;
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
  // 行级差异超出预算(锚点之间仍有大段改动,Myers 要跑到超时)→ 整篇按字符(原行为,这种输入只要几毫秒)。编辑时
  // @codemirror/merge 对受影响的块再调本函数:此前每键卡到 1 秒超时
  // 先整篇按行 Myers(结果最好;同 VSCode),短预算内跑完就用;改动分散的大文件跑不完 → 锚点切段(唯一行少且挪了位置时锚点
  // 会把中间重复行判成整段改动,所以不首选)
  // 时限不是硬上限:超时后 @codemirror/merge 转粗略匹配,重复行很多的大文件上它自己要 1 秒多 → 只在行数不大时先试
  let blocks: readonly Block[] | null = null;
  const totalLines = symA.length + symB.length;
  if (totalLines <= MYERS_FIRST_MAX_LINES) {
    const started = Date.now();
    const direct = diff(symA, symB, { timeout: MYERS_FIRST_BUDGET_MS });
    if (Date.now() - started < MYERS_FIRST_BUDGET_MS) blocks = direct;
  } else if (editDistanceWithin(symA, symB, Math.floor(LARGE_MYERS_WORK / totalLines))) {
    // 大文件只改了几行(含唯一行挪了位置,锚点会把中间重复行判成整段改动):编辑距离小,整篇 Myers 照样快
    blocks = diff(symA, symB);
  }
  blocks ??= anchoredDiff(symA, symB, Date.now() + LINE_DIFF_BUDGET_MS);
  if (blocks === null) return diff(a, b, inner);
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
