// 资源管理器树内查找(VSCode 树的 FindController / FindFilter,src/vs/base/browser/ui/tree/abstractTree.ts):⌥⌘F(其它
// Ctrl+Alt+F)在树顶打开查找条,对显示中的行(已展开目录的子孙)按名字模糊匹配并高亮命中字符;「筛选」模式隐藏不匹配的行,
// 保留命中项的祖先目录(TreeVisibility.Recurse)。不对未展开 / 未加载的目录做磁盘搜索 —— 那是 ⌘P 的事。
// 打分沿用 Quick Open 的 scoreFuzzy(fuzzy-scorer.ts);VSCode 树用 filters.ts fuzzyScore,两者都是「查询字符按序出现」的子序列匹配。
// BDD: src/__tests__/explorer-tree-find/

import { isSameOrInsidePath, pathEquals } from '@/lib/path-cross';
import { scoreFuzzy, toLowerSameLength } from '@/lib/fuzzy-scorer';
import { dirname } from './path-utils';

/** 输入停顿这么久后才重新匹配(大树上逐键匹配 + 重渲会卡输入)。 */
export const TREE_FIND_DEBOUNCE_MS = 100;

export interface TreeFindItem {
  readonly id: string;
  readonly name: string;
}

export interface TreeFindResult {
  /** 命中项 id → 名字里命中字符的下标(升序)。 */
  readonly matches: ReadonlyMap<string, readonly number[]>;
  /** 筛选模式下保留显示的 id(命中项 + 其祖先目录);高亮模式 null(全部显示)。 */
  readonly kept: ReadonlySet<string> | null;
}

/** 在 items(显示中的行)里按 pattern 查找。pattern 为空 → null(不查找:全部显示、无高亮)。 */
export function computeTreeFind(
  items: readonly TreeFindItem[],
  pattern: string,
  filter: boolean,
  rootPath: string,
): TreeFindResult | null {
  if (pattern === '') return null;
  // 名字与查询都按 NFC 比(macOS 磁盘名常是 NFD:`cafe\u0301`、韩文字母拆开的 한;键入跳转 / Quick Open 同样 NFC)
  const query = pattern.normalize('NFC');
  const lower = toLowerSameLength(query);
  const matches = new Map<string, readonly number[]>();
  for (const it of items) {
    const nfc = it.name.normalize('NFC');
    const [score, positions] = scoreFuzzy(nfc, query, lower, true);
    if (score > 0) matches.set(it.id, nfc === it.name ? positions : toOriginalIndices(it.name, positions));
  }
  if (!filter) return { matches, kept: null };
  const kept = new Set<string>();
  for (const id of matches.keys()) {
    for (let p = id; !kept.has(p); ) {
      kept.add(p);
      const parent = dirname(p);
      if (parent === p || pathEquals(parent, rootPath) || !isSameOrInsidePath(rootPath, parent)) break;
      p = parent;
    }
  }
  return { matches, kept };
}

/**
 * NFC 名字里的命中下标 → 原名(非 NFC)的下标:逐码点累加原名前缀,看它的 NFC 长到第几个码元。前缀 NFC 变长 → 本码点的
 * 码元属于新出现的 NFC 字符;没变长(组合进前一个字,如 U+0301、韩文的中声 / 终声)→ 属于前一个 NFC 字符。
 * 一个 NFC 字符命中即高亮组成它的全部原码元(只高亮 ᄒ 会把 한 拆开显示)。
 */
function toOriginalIndices(name: string, nfcPositions: readonly number[]): number[] {
  const owners: number[][] = []; // NFC 下标 → 原名下标
  let prefixLen = 0;
  let offset = 0;
  for (const ch of name) {
    const len = name.slice(0, offset + ch.length).normalize('NFC').length;
    const units = Array.from({ length: ch.length }, (_, k) => offset + k);
    if (len > prefixLen) {
      for (let j = prefixLen; j < len; j++) owners[j] = units;
    } else if (len > 0) {
      (owners[len - 1] ??= []).push(...units);
    }
    prefixLen = len;
    offset += ch.length;
  }
  const out = new Set<number>();
  for (const j of nfcPositions) for (const i of owners[j] ?? []) out.add(i);
  return [...out].sort((a, b) => a - b);
}

export interface TreeRowPosition {
  /** 在同父可见兄弟中的序号(0 起,同 headless-tree itemMeta.posInSet)。 */
  readonly posInSet: number;
  readonly setSize: number;
}

/**
 * 筛选模式下读屏的位置信息:按显示中的行(DFS 顺序 + 层级)重算每行在同父可见兄弟里的序号与兄弟数
 * (VSCode abstractTree.ts TreeNodeListAccessibilityProvider getSetSize / getPosInSet:visibleChildrenCount /
 * visibleChildIndex + 1;headless-tree 的 aria-setsize / aria-posinset 按父目录全部子项)。
 */
export function visibleTreePositions(
  rows: readonly { readonly id: string; readonly level: number }[],
): Map<string, TreeRowPosition> {
  const out = new Map<string, TreeRowPosition>();
  const stack: string[][] = []; // stack[level] = 当前父目录下已见的可见兄弟
  const flush = (g: string[] | undefined) => g?.forEach((gid, i) => out.set(gid, { posInSet: i, setSize: g.length }));
  for (const { id, level } of rows) {
    // 更浅的行结束更深层的兄弟组(组已完整)
    while (stack.length > level + 1) flush(stack.pop());
    (stack[level] ??= []).push(id);
  }
  while (stack.length > 0) flush(stack.pop());
  return out;
}

/**
 * 命中项之间移动(VSCode 查找打开且命中 > 1 时 ↑ / ↓ 只在命中项间移动):从 from 起按 step 找下一个命中的下标。
 * inclusive:from 本身命中也算(键入后焦点落到当前项或其后第一个命中,VSCode focusNext(0))。loop:到头后从另一端接着找。
 * 无 → -1。
 */
export function nextMatchIndex(
  ids: readonly (string | null)[],
  matches: { has(id: string): boolean },
  from: number,
  step: 1 | -1,
  options: { readonly inclusive?: boolean; readonly loop?: boolean } = {},
): number {
  const n = ids.length;
  if (n === 0) return -1;
  const start = options.inclusive ? from : from + step;
  for (let k = 0; k < n; k++) {
    let i = start + k * step;
    if (i < 0 || i >= n) {
      if (!options.loop) return -1;
      i = ((i % n) + n) % n;
    }
    const id = ids[i];
    if (id !== null && id !== undefined && matches.has(id)) return i;
  }
  return -1;
}
