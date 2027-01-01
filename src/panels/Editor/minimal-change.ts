// 把文档换成另一版本时的差异:
//   - documentChanges:细粒度多段差异,外部重载 / 还原 / 「不保存」关闭 / 同一文档的视图之间对不上版本 / 格式化文档时用 —— 只替换真正改了的区段,
//     撤销历史与光标按区段映射。VSCode ModelService._computeEdits 取单段(按行去公共前后缀);它的撤销栈属于 text model、各编辑器
//     共享,单段替换不影响别的编辑器的撤销。这里每个编辑器组各一个撤销栈,单段替换会把别组的输入卷进重载区段,撤重载时被搬走 / 重复
//    (第 91 轮审计),故取细粒度(刻意差异)。做法同 VSCode 差异编辑器(defaultLinesDiffComputer:先按行哈希求行级差异,再只在改动的
//     行内细化到字符,限时),行级先取两边各只出现一次的行作锚点(patience diff)再在锚点之间用 Myers;总工作量有上限,超出的区段退回
//     单段(第 92 轮审计:原先整篇按字符求差异,1 万行每 10 行改一处 19s、10 万行 > 12 分钟,超时设置不生效)。
//   - minimalChange:单段最小替换(去掉公共前后缀),冲突对比视图用。

import { EditorSelection, type ChangeSet, type Text } from '@codemirror/state';

/** 一次差异计算的工作量上限(比较 / 计数的次数;超出后其余区段各取单段替换):挡住很大且差别很大的文档卡住界面。 */
export const DOCUMENT_DIFF_BUDGET = 1_000_000;
/** 一段 Myers 搜索至多的编辑距离(回溯记录约占 D² 个整数)。 */
const MYERS_MAX_D = 1024;
/** 区段(两边行数之和)不长于此 → 直接 Myers,不先找锚点。 */
const PATIENCE_MIN = 64;

/** 一段差异:[fromA, toA, fromB, toB](toA = fromA 为插入,toB = fromB 为删除)。 */
type Hunk = [number, number, number, number];
type Eq = (i: number, j: number) => boolean;
interface Budget {
  left: number;
}

export interface DocumentChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

// 同一次重载 / 还原,各组的视图与缓存状态拿同一对内容来求差异:只算一次,共享结果(调用方不改动它)。各视图在随后的渲染提交里取用,
// 稍后释放(不长期留着旧内容)。
let memo: { prev: string; next: string; changes: readonly DocumentChange[] } | null = null;
let memoTimer: ReturnType<typeof setTimeout> | undefined;
const MEMO_KEEP_MS = 2000;

/**
 * prev → next 的细粒度差异(文档坐标,即 LF 拼接后的文本;相同 → 空)。整行的插入 / 删除统一写成「上一行行尾的换行 + 该行」
 *(`\nB` 插在 A 的行尾,而不是 `B\n` 插在下一行行首;两种写法结果相同):别的组之后在该行行尾输入(最常见)落在区段之外,
 * 撤销这次重载时整行连同换行撤掉,不把那段输入拼到下一行。落点有歧义(重复内容)时取最靠后的,与「最长公共前缀」单段替换的选法一致
 *(`ab` → `abab` 是在后面插 `ab`)。
 */
export function documentChanges(prev: string, next: string): readonly DocumentChange[] {
  if (prev === next) return [];
  if (memo && memo.prev === prev && memo.next === next) return memo.changes;
  const changes = hunksOf(prev, next).map(([fromA, toA, fromB, toB]): DocumentChange => {
    const insert = next.slice(fromB, toB);
    if (fromA > 0 && prev.charCodeAt(fromA - 1) === 10) {
      if (fromA === toA && insert.endsWith('\n')) return { from: fromA - 1, to: fromA - 1, insert: `\n${insert.slice(0, -1)}` };
      if (insert === '' && toA > fromA && prev.charCodeAt(toA - 1) === 10) return { from: fromA - 1, to: toA - 1, insert };
    }
    return { from: fromA, to: toA, insert };
  });
  memo = { prev, next, changes };
  clearTimeout(memoTimer);
  memoTimer = setTimeout(() => (memo = null), MEMO_KEEP_MS);
  return changes;
}

function hunksOf(a: string, b: string): Hunk[] {
  const budget: Budget = { left: DOCUMENT_DIFF_BUDGET };
  // 公共前后缀退到行边界(小改动的大文件不必逐行比较)
  const max = Math.min(a.length, b.length);
  let p = 0;
  while (p < max && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
  // 前缀退到公共前缀里最后一个换行之后,后缀从公共后缀里第一个换行之后起:两边在这两处都是行首
  const from = p === 0 ? 0 : a.lastIndexOf('\n', p - 1) + 1;
  const tail = s === 0 ? -1 : a.indexOf('\n', a.length - s);
  const suffix = tail < 0 ? 0 : a.length - tail - 1;
  const linesA = new LineIndex(a, from, a.length - suffix);
  const linesB = new LineIndex(b, from, b.length - suffix, linesA.ids);
  const lineHunks: Hunk[] = [];
  lineDiff(linesA.lines, linesB.lines, 0, linesA.lines.length, 0, linesB.lines.length, budget, lineHunks);
  const A = linesA.lines;
  const B = linesB.lines;
  const hunks = normalized(lineHunks, A.length, B.length, (i, j) => A[i] === A[j], (i, j) => B[i] === B[j]);
  // 行内细化:行数相同 → 逐行配对细化(整篇缩进等);否则整块细化
  const out: Hunk[] = [];
  for (const [la0, la1, lb0, lb1] of hunks) {
    if (la1 - la0 === lb1 - lb0) {
      for (let k = 0; k < la1 - la0; k++) {
        charDiff(a, b, linesA.start(la0 + k), linesA.start(la0 + k + 1), linesB.start(lb0 + k), linesB.start(lb0 + k + 1), budget, out);
      }
    } else {
      charDiff(a, b, linesA.start(la0), linesA.start(la1), linesB.start(lb0), linesB.start(lb1), budget, out);
    }
  }
  return out;
}

/** text[from, to) 的各行(每行连同其换行;末行可无换行)→ 行号(内容相同的行同号,两边共用 ids)。 */
class LineIndex {
  readonly lines: Int32Array;
  private readonly starts: number[] = [];

  constructor(
    text: string,
    from: number,
    to: number,
    readonly ids: Map<string, number> = new Map(),
  ) {
    const out: number[] = [];
    for (let at = from; at < to; ) {
      const nl = text.indexOf('\n', at);
      const end = nl < 0 || nl >= to ? to : nl + 1;
      const line = text.slice(at, end);
      let id = ids.get(line);
      if (id === undefined) ids.set(line, (id = ids.size));
      this.starts.push(at);
      out.push(id);
      at = end;
    }
    this.starts.push(to);
    this.lines = Int32Array.from(out);
  }

  /** 第 i 行的起点(i = 行数 → 末尾)。 */
  start(i: number): number {
    return this.starts[i]!;
  }
}

/** 行级差异:去公共首尾行 → 两边各只出现一次的行作锚点(取最长的保序子列)分段递归 → 没有锚点的段用 Myers → 都不行(超工作量)单段。 */
function lineDiff(A: Int32Array, B: Int32Array, a0: number, a1: number, b0: number, b1: number, budget: Budget, out: Hunk[]): void {
  while (a0 < a1 && b0 < b1 && A[a0] === B[b0]) {
    a0++;
    b0++;
  }
  while (a1 > a0 && b1 > b0 && A[a1 - 1] === B[b1 - 1]) {
    a1--;
    b1--;
  }
  // 一边已空 / 两边各剩一行(首尾已比过,必不同)→ 就是一段
  if (a0 === a1 || b0 === b1 || (a1 - a0 === 1 && b1 - b0 === 1)) {
    if (a0 < a1 || b0 < b1) out.push([a0, a1, b0, b1]);
    return;
  }
  if (budget.left > 0 && a1 - a0 + b1 - b0 > PATIENCE_MIN) {
    const anchors = uniqueAnchors(A, a0, a1, B, b0, b1, budget);
    if (anchors.length > 0) {
      let pa = a0;
      let pb = b0;
      for (const [ia, ib] of anchors) {
        lineDiff(A, B, pa, ia, pb, ib, budget, out);
        pa = ia + 1;
        pb = ib + 1;
      }
      lineDiff(A, B, pa, a1, pb, b1, budget, out);
      return;
    }
  }
  const hunks = budget.left > 0 ? myers(a0, a1, b0, b1, (i, j) => A[i] === B[j], budget) : null;
  if (hunks) for (const h of hunks) out.push(h);
  else out.push([a0, a1, b0, b1]);
}

/** 区段内两边各恰好出现一次的行,按 A 中顺序取 B 中位置递增的最长子列(patience sorting)。 */
function uniqueAnchors(A: Int32Array, a0: number, a1: number, B: Int32Array, b0: number, b1: number, budget: Budget): [number, number][] {
  budget.left -= a1 - a0 + b1 - b0;
  const inA = new Map<number, number>(); // 行号 → 在 A 中的位置;出现多次 → -1
  for (let i = a0; i < a1; i++) inA.set(A[i]!, inA.has(A[i]!) ? -1 : i);
  const inB = new Map<number, number>();
  for (let j = b0; j < b1; j++) {
    const id = B[j]!;
    if ((inA.get(id) ?? -1) >= 0) inB.set(id, inB.has(id) ? -1 : j);
  }
  const pairs: [number, number][] = [];
  for (let i = a0; i < a1; i++) {
    const j = inB.get(A[i]!);
    if (j !== undefined && j >= 0) pairs.push([i, j]);
  }
  // 最长递增子列(按 B 中位置):tails[k] = 长度 k+1 的子列末项在 pairs 中的下标
  const tails: number[] = [];
  const prevOf = new Int32Array(pairs.length);
  for (let i = 0; i < pairs.length; i++) {
    const j = pairs[i]![1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]!]![1] < j) lo = mid + 1;
      else hi = mid;
    }
    prevOf[i] = lo > 0 ? tails[lo - 1]! : -1;
    tails[lo] = i;
  }
  const out: [number, number][] = [];
  for (let i = tails.length > 0 ? tails[tails.length - 1]! : -1; i >= 0; i = prevOf[i]!) out.push(pairs[i]!);
  return out.reverse();
}

/** 字符级细化 a[fa, ta) → b[fb, tb):去公共前后缀 → Myers → 超工作量单段;落点有歧义取最靠后的,不拆代理对。 */
function charDiff(a: string, b: string, fa: number, ta: number, fb: number, tb: number, budget: Budget, out: Hunk[]): void {
  const end = ta;
  const endB = tb;
  while (fa < ta && fb < tb && a.charCodeAt(fa) === b.charCodeAt(fb)) {
    fa++;
    fb++;
  }
  while (ta > fa && tb > fb && a.charCodeAt(ta - 1) === b.charCodeAt(tb - 1)) {
    ta--;
    tb--;
  }
  if (fa === ta && fb === tb) return;
  const found = fa < ta && fb < tb && budget.left > 0 ? myers(fa, ta, fb, tb, (i, j) => a.charCodeAt(i) === b.charCodeAt(j), budget) : null;
  const hunks = normalized(
    found ?? [[fa, ta, fb, tb]],
    end,
    endB,
    (i, j) => a.charCodeAt(i) === a.charCodeAt(j),
    (i, j) => b.charCodeAt(i) === b.charCodeAt(j),
  );
  for (const h of hunks) {
    // 边界落在代理对中间(前一个公共字符是高位代理 / 后一个是低位代理)→ 向外扩一位
    if (isHighSurrogate(a.charCodeAt(h[0] - 1)) && (isLowSurrogate(a.charCodeAt(h[0])) || isLowSurrogate(b.charCodeAt(h[2])))) {
      h[0]--;
      h[2]--;
    }
    if (isLowSurrogate(a.charCodeAt(h[1])) && (isHighSurrogate(a.charCodeAt(h[1] - 1)) || isHighSurrogate(b.charCodeAt(h[3] - 1)))) {
      h[1]++;
      h[3]++;
    }
    const last = out[out.length - 1];
    if (last && last[1] >= h[0]) {
      last[1] = h[1];
      last[3] = h[3];
    } else out.push(h);
  }
}

/**
 * Myers 1986「An O(ND) Difference Algorithm」:A[a0, a1) → B[b0, b1) 的最短编辑序列(eq 按绝对下标比较)。编辑距离超过 MYERS_MAX_D /
 * 用完工作量 → null。
 */
function myers(a0: number, a1: number, b0: number, b1: number, eq: Eq, budget: Budget): Hunk[] | null {
  const n = a1 - a0;
  const m = b1 - b0;
  const maxD = Math.min(n + m, MYERS_MAX_D);
  const off = maxD + 1;
  // v[off + k]:对角线 k(= x - y)上走到的最远 x;-1 = 走不到
  const v = new Int32Array(2 * maxD + 3).fill(-1);
  v[off + 1] = 0;
  const trace: Int32Array[] = [];
  for (let d = 0; d <= maxD; d++) {
    for (let k = -d; k <= d; k += 2) {
      const dir = direction(v[off + k + 1]!, v[off + k - 1]!, k, n, m);
      if (dir === NONE) {
        v[off + k] = -1;
        continue;
      }
      let x = dir === DOWN ? v[off + k + 1]! : v[off + k - 1]! + 1;
      let y = x - k;
      const x0 = x;
      while (x < n && y < m && eq(a0 + x, b0 + y)) {
        x++;
        y++;
      }
      budget.left -= 1 + x - x0;
      v[off + k] = x;
      if (x >= n && y >= m) {
        trace.push(v.slice(off - d, off + d + 1));
        return backtrack(trace, n, m, a0, b0);
      }
    }
    trace.push(v.slice(off - d, off + d + 1));
    if (budget.left <= 0) return null;
  }
  return null;
}

const NONE = -1;
const DOWN = 1;
const RIGHT = 0;

/**
 * 对角线 k 这一轮的起点从哪来:k+1 下移(插入一个 B 元素,x 不变,上一轮在那条对角线走到 fromDown)或 k-1 右移(删除一个 A 元素,
 * x + 1,上一轮走到 fromRight),取走得更远的;出界的一步不取;都走不到 → NONE。
 */
function direction(fromDown: number, fromRight: number, k: number, n: number, m: number): number {
  const okDown = fromDown >= 0 && fromDown - k <= m;
  const okRight = fromRight >= 0 && fromRight + 1 <= n;
  if (okDown && (!okRight || fromDown >= fromRight + 1)) return DOWN;
  return okRight ? RIGHT : NONE;
}

/** 从终点沿记录的各轮(trace[d] = 第 d 轮后对角线 -d..d 的值)走回起点,公共段(snake)之间的空隙即差异段。 */
function backtrack(trace: Int32Array[], n: number, m: number, a0: number, b0: number): Hunk[] {
  const snakes: [number, number, number, number][] = []; // [sx, sy, ex, ey]
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const prev = trace[d - 1]!;
    const at = (k: number): number => (k < -(d - 1) || k > d - 1 ? -1 : prev[k + d - 1]!);
    const k = x - y;
    const down = direction(at(k + 1), at(k - 1), k, n, m) === DOWN;
    const sx = down ? at(k + 1) : at(k - 1) + 1;
    snakes.push([sx, sx - k, x, y]);
    // 上一轮的终点:下移前 (sx, sy - 1) / 右移前 (sx - 1, sy)
    x = down ? sx : sx - 1;
    y = down ? sx - k - 1 : sx - k;
  }
  snakes.push([0, 0, x, y]);
  snakes.reverse();
  const hunks: Hunk[] = [];
  for (let i = 1; i < snakes.length; i++) {
    const [, , px, py] = snakes[i - 1]!;
    const [sx, sy] = snakes[i]!;
    const last = hunks[hunks.length - 1];
    if (last && last[1] === a0 + px && last[3] === b0 + py) {
      last[1] = a0 + sx;
      last[3] = b0 + sy;
    } else hunks.push([a0 + px, a0 + sx, b0 + py, b0 + sy]);
  }
  return hunks;
}

/**
 * 纯插入 / 纯删除在重复内容里落点有歧义:尽量往后挪(插入的首项等于其后的公共项 → 整段后移一位;删除同理),再合并相接的段。
 * 结果与「最长公共前缀」单段替换的落点一致(`ab` → `abab` 在后面插)。endA / endB:可挪到的上界(之后不再是公共内容)。
 */
function normalized(hunks: Hunk[], endA: number, endB: number, eqA: Eq, eqB: Eq): Hunk[] {
  const out: Hunk[] = [];
  for (let i = 0; i < hunks.length; i++) {
    const h: Hunk = [...hunks[i]!];
    const next = hunks[i + 1];
    const limA = next ? next[0] : endA;
    const limB = next ? next[2] : endB;
    const pureInsert = h[0] === h[1];
    const pureDelete = h[2] === h[3];
    while (h[1] < limA && h[3] < limB && ((pureInsert && eqB(h[2], h[3])) || (pureDelete && eqA(h[0], h[1])))) {
      h[0]++;
      h[1]++;
      h[2]++;
      h[3]++;
    }
    const last = out[out.length - 1];
    if (last && last[1] === h[0] && last[3] === h[2]) {
      last[1] = h[1];
      last[3] = h[3];
    } else out.push(h);
  }
  return out;
}

/**
 * prev → next 的单段最小替换(去掉公共前缀与后缀;文档坐标,即 LF 拼接后的文本)。无公共前后缀(整篇不同)/ 无变化
 * → null(调用方整篇替换)。
 */
export function minimalChange(
  prev: string,
  next: string,
): { from: number; to: number; insert: string } | null {
  if (prev === next) return null;
  const max = Math.min(prev.length, next.length);
  let p = 0;
  while (p < max && prev.charCodeAt(p) === next.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && prev.charCodeAt(prev.length - 1 - s) === next.charCodeAt(next.length - 1 - s)) s++;
  // 不把代理对拆在两半(前缀停在高位代理之后 / 后缀起点是低位代理)
  if (p > 0 && isHighSurrogate(prev.charCodeAt(p - 1))) p--;
  if (s > 0 && isLowSurrogate(prev.charCodeAt(prev.length - s))) s--;
  if (p === 0 && s === 0) return null;
  return { from: p, to: prev.length - s, insert: next.slice(p, next.length - s) };
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * 外部改动(重读磁盘 / 另一编辑器组改了同一文件)后的选区:对齐 VSCode 光标的 TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges
 *(oneCursor.ts):每个选区各自判断,恰在选区边上插入的文本并入选区;空光标并入后折叠到末尾(readSelectionFromMarkers
 * collapseToEnd)—— 光标停在文件末尾时外部追加,光标跟到新末尾(日志跟随);在别处的光标照常随改动映射。不滚动(VSCode 从标记恢复
 * 选区时不 reveal)。CodeMirror 默认映射把边上的插入放到光标 / 选区之外。
 */
export function selectionGrowingAtEdges(selection: EditorSelection, changes: ChangeSet, reloadedFrom?: Text): EditorSelection {
  // 重载(reloadedFrom = 重载前的文档,改动来自 documentChanges)在文件中部插入整行写成「上一行行尾插入 `\n` + 该行」,插入点正是
  // 上一行行尾 —— 停在那里的光标 / 选区末端不该并进插入的行(VSCode 重载按行编辑,起点是下一行行首,不在光标边上)。只认旧文档在
  // 插入点处就是换行的(行中间插入 `\nZ` 不算);文件末尾追加照常跟随。套用另一组的原始修改不传:那是真实输入(行尾回车),照常跟随。
  const lineInserts = new Set<number>();
  if (reloadedFrom) {
    changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      if (fromA === toA && inserted.sliceString(0, 1) === '\n' && reloadedFrom.sliceString(fromA, fromA + 1) === '\n') lineInserts.add(fromA);
    });
  }
  const grow = (pos: number) => changes.mapPos(pos, lineInserts.has(pos) ? -1 : 1);
  return EditorSelection.create(
    selection.ranges.map((r) => {
      if (r.empty) return EditorSelection.cursor(grow(r.head));
      const from = changes.mapPos(r.from, -1);
      const to = grow(r.to);
      return r.anchor <= r.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from);
    }),
    selection.mainIndex,
  );
}
