// 侧栏「大纲」视图的纯逻辑(对齐 VSCode outline 视图):符号树 → 可见行(折叠 / 过滤 / 排序)、当前节所在的可见行、树键盘导航。
// BDD: src/__tests__/markdown-outline/

import { fuzzyMatchIndices, fuzzyScore } from '@/plugins/command-palette/fuzzy';
import type { MarkdownSymbol } from '@/panels/Editor/markdown-outline-model';

/** 排序方式(VSCode outline.sortBy:position / name;Markdown 标题只有一个类别,「按类别」等同按位置,不提供)。 */
export type OutlineSortBy = 'position' | 'name';

export interface OutlineRow {
  /** 稳定 id:上级 id + 名称 + 同名序号(重新解析后折叠状态 / 键盘焦点按它保留)。 */
  readonly id: string;
  readonly symbol: MarkdownSymbol;
  /** aria-level(1 起)。 */
  readonly level: number;
  readonly hasChildren: boolean;
  readonly expanded: boolean;
  /** aria-posinset / aria-setsize(同级可见项中)。 */
  readonly posInSet: number;
  readonly setSize: number;
  readonly parentId: string | null;
  /** 过滤命中的下标(标题文字内);未过滤 / 仅因后代命中而保留 → null。 */
  readonly matches: readonly number[] | null;
}

export interface OutlineRowsOptions {
  readonly collapsed: ReadonlySet<string>;
  readonly filter: string;
  readonly sortBy: OutlineSortBy;
}

export interface OutlineRows {
  readonly rows: readonly OutlineRow[];
  /** 符号序号 → 行 id(含折叠 / 过滤掉的;跟随光标找可见祖先用)。 */
  readonly idOfOrdinal: ReadonlyMap<number, string>;
  /** 行 id → 上级 id。 */
  readonly parentOf: ReadonlyMap<string, string | null>;
  /** 可见行 id → 下标。 */
  readonly indexOf: ReadonlyMap<string, number>;
  /** 有子项的全部符号的行 id(含折叠 / 过滤掉的;「全部折叠」用)。 */
  readonly collapsibleIds: readonly string[];
}

/** id 段转义:只转 `%` `/` `#`(encodeURIComponent 遇到孤立代理会抛,标题里可由 `&#xD800;` 之类得到)。 */
const escapeIdSegment = (name: string): string =>
  name.replace(/[%/#]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);

/** 符号 → 稳定行 id(按文档顺序编号,与排序无关)。 */
function assignIds(roots: readonly MarkdownSymbol[]): Map<MarkdownSymbol, string> {
  const ids = new Map<MarkdownSymbol, string>();
  const walk = (list: readonly MarkdownSymbol[], parentId: string): void => {
    const seen = new Map<string, number>();
    for (const sym of list) {
      const n = seen.get(sym.name) ?? 0;
      seen.set(sym.name, n + 1);
      // 名字转义:标题文字可含 `/`、`#`,原样拼会让不同路径的两行 id 相同(共享折叠状态、跟随光标定位错行)
      const id = `${parentId}/${escapeIdSegment(sym.name)}#${n}`;
      ids.set(sym, id);
      walk(sym.children, id);
    }
  };
  walk(roots, '');
  return ids;
}

// VSCode documentSymbolsTree DocumentSymbolComparator.compareByName:Intl.Collator(undefined, { numeric: true })(默认区分大小写 /
// 重音)比较 symbol.name(Markdown 为 `## 标题`,同级里浅的标题在前),打平按位置
const nameCollator = new Intl.Collator(undefined, { numeric: true });
const byName = (a: MarkdownSymbol, b: MarkdownSymbol): number => nameCollator.compare(a.name, b.name) || a.ordinal - b.ordinal;

/**
 * 可见行:过滤非空时只留命中项及其祖先;折叠按 collapsed(过滤期间调用方传过滤用的临时折叠状态 —— VSCode 过滤开始时展开全部、
 * 过滤期间照常折叠 / 展开,见 outline-store filtering);排序按同级排(按名称 = 标题文字自然序)。
 */
export function buildOutlineRows(roots: readonly MarkdownSymbol[], opts: OutlineRowsOptions): OutlineRows {
  const filter = opts.filter;
  const rows: OutlineRow[] = [];
  const idOfOrdinal = new Map<number, string>();
  const parentOf = new Map<string, string | null>();
  const indexOf = new Map<string, number>();
  const collapsibleIds: string[] = [];
  const ids = assignIds(roots);

  // 过滤:后代命中的符号要保留(先算一遍保留集合)
  const keep = new Set<MarkdownSymbol>();
  const hits = new Map<MarkdownSymbol, readonly number[]>();
  const mark = (list: readonly MarkdownSymbol[]): boolean => {
    let any = false;
    for (const sym of list) {
      const childHit = mark(sym.children);
      // 按符号名(`## 标题`)匹配,同 VSCode 大纲 getKeyboardNavigationLabel = symbol.name
      const m = filter && fuzzyScore(filter, sym.name) !== null ? fuzzyMatchIndices(filter, sym.name) : null;
      if (m) hits.set(sym, m);
      if (m || childHit) {
        keep.add(sym);
        any = true;
      }
    }
    return any;
  };
  if (filter) mark(roots);

  const walk = (list: readonly MarkdownSymbol[], parentId: string | null, level: number, visible: boolean): void => {
    const ordered = opts.sortBy === 'name' ? [...list].sort(byName) : list;
    const shown = filter ? ordered.filter((s) => keep.has(s)) : ordered;
    let pos = 0;
    for (const sym of ordered) {
      const id = ids.get(sym)!;
      idOfOrdinal.set(sym.ordinal, id);
      if (sym.children.length > 0) collapsibleIds.push(id);
      parentOf.set(id, parentId);
      const isShown = visible && (!filter || keep.has(sym));
      const hasChildren = filter ? sym.children.some((c) => keep.has(c)) : sym.children.length > 0;
      const expanded = hasChildren && !opts.collapsed.has(id);
      if (isShown) {
        pos++;
        indexOf.set(id, rows.length);
        rows.push({
          id,
          symbol: sym,
          level,
          hasChildren,
          expanded,
          posInSet: pos,
          setSize: shown.length,
          parentId,
          matches: hits.get(sym) ?? null,
        });
      }
      walk(sym.children, id, level + 1, isShown && expanded);
    }
  };
  walk(roots, null, 1, true);
  return { rows, idOfOrdinal, parentOf, indexOf, collapsibleIds };
}

/**
 * 当前节(符号序号)所在的可见行下标 —— 该符号被折叠 / 过滤掉时取最近的可见祖先(跟随光标先展开它的上级,见 ancestorIdsOfOrdinal;
 * 过滤掉的仍落在可见祖先,同 VSCode revealActiveElement「STILL not visible -> try parent」)。没有 → -1。
 */
export function rowIndexOfOrdinal(model: OutlineRows, ordinal: number): number {
  if (ordinal < 0) return -1;
  let id: string | null | undefined = model.idOfOrdinal.get(ordinal);
  while (id) {
    const at = model.indexOf.get(id);
    if (at !== undefined) return at;
    id = model.parentOf.get(id);
  }
  return -1;
}

/** 符号的全部上级的行 id(由近到远;跟随光标展开用,VSCode tree.reveal → expandTo)。 */
export function ancestorIdsOfOrdinal(model: OutlineRows, ordinal: number): string[] {
  const out: string[] = [];
  const self = model.idOfOrdinal.get(ordinal);
  for (let id = self === undefined ? null : (model.parentOf.get(self) ?? null); id !== null; id = model.parentOf.get(id) ?? null) out.push(id);
  return out;
}

/** 键盘动作(VSCode 树 / 同资源管理器与搜索结果树):返回新的活动行 / 折叠切换 / 打开。 */
export type OutlineKeyAction =
  | { readonly kind: 'move'; readonly index: number }
  | { readonly kind: 'toggle'; readonly id: string; readonly expand: boolean }
  | { readonly kind: 'open'; readonly index: number }
  | null;

/**
 * ↑↓ 移动,Home / End 首尾,→ 展开(已展开 → 第一个子项),← 折叠(已折叠 / 叶子 → 上级),Enter 打开,
 * 空格:有子项 → 切换展开 / 折叠,叶子 → 打开(VSCode list.toggleExpand)。
 * PageUp / PageDown 由调用方按可视行数处理(list-page-nav)。
 */
export function outlineKeyAction(rows: readonly OutlineRow[], active: number, key: string): OutlineKeyAction {
  if (rows.length === 0) return null;
  const cur = active < 0 ? 0 : Math.min(active, rows.length - 1);
  const row = rows[cur]!;
  switch (key) {
    case 'ArrowDown':
      return { kind: 'move', index: active < 0 ? 0 : Math.min(rows.length - 1, cur + 1) };
    case 'ArrowUp':
      return { kind: 'move', index: Math.max(0, cur - 1) };
    case 'Home':
      return { kind: 'move', index: 0 };
    case 'End':
      return { kind: 'move', index: rows.length - 1 };
    case 'ArrowRight':
      if (!row.hasChildren) return null;
      return row.expanded ? { kind: 'move', index: cur + 1 } : { kind: 'toggle', id: row.id, expand: true };
    case 'ArrowLeft': {
      if (row.hasChildren && row.expanded) return { kind: 'toggle', id: row.id, expand: false };
      if (row.parentId === null) return null;
      const parent = rows.findIndex((r) => r.id === row.parentId);
      return parent >= 0 ? { kind: 'move', index: parent } : null;
    }
    case ' ':
      // VSCode list.toggleExpand:焦点项可折叠 → 切换展开(大纲未设 disableExpandOnSpacebar),否则保留焦点打开
      if (row.hasChildren) return { kind: 'toggle', id: row.id, expand: !row.expanded };
      return { kind: 'open', index: cur };
    case 'Enter':
      return { kind: 'open', index: cur };
    default:
      return null;
  }
}
