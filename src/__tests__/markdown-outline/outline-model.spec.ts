// BDD: markdown-outline 第 4 条 —— 大纲行模型(折叠 / 过滤 / 排序 / 稳定 id)、跟随光标落点、树键盘。见同目录 README。
import { describe, expect, it } from 'vitest';
import { parseMarkdownSymbols } from '@/panels/Editor/markdown-symbols';
import { ancestorIdsOfOrdinal, buildOutlineRows, outlineKeyAction, rowIndexOfOrdinal } from '@/panels/Outline/outline-model';

const SRC = ['# Zeta', '## beta', '### gamma', '## Alpha', '# Delta', '## beta'].join('\n');
const outline = parseMarkdownSymbols(SRC);
const NONE = new Set<string>();

const names = (rows: ReturnType<typeof buildOutlineRows>['rows']) => rows.map((r) => `${r.level}:${r.symbol.text}`);

describe('可见行', () => {
  it('按位置:深度优先,aria-level / posinset / setsize / 有子项与展开', () => {
    const { rows } = buildOutlineRows(outline.roots, { collapsed: NONE, filter: '', sortBy: 'position' });
    expect(names(rows)).toEqual(['1:Zeta', '2:beta', '3:gamma', '2:Alpha', '1:Delta', '2:beta']);
    expect(rows.map((r) => [r.posInSet, r.setSize])).toEqual([
      [1, 2],
      [1, 2],
      [1, 1],
      [2, 2],
      [2, 2],
      [1, 1],
    ]);
    expect(rows.map((r) => r.hasChildren)).toEqual([true, true, false, false, true, false]);
    expect(rows.every((r) => !r.hasChildren || r.expanded)).toBe(true);
  });

  it('id 稳定且唯一(同名同级按出现次序编号;与排序无关)', () => {
    const a = buildOutlineRows(outline.roots, { collapsed: NONE, filter: '', sortBy: 'position' });
    const b = buildOutlineRows(outline.roots, { collapsed: NONE, filter: '', sortBy: 'name' });
    expect(new Set(a.rows.map((r) => r.id)).size).toBe(a.rows.length);
    expect(new Set(b.rows.map((r) => r.id))).toEqual(new Set(a.rows.map((r) => r.id)));
    expect(a.collapsibleIds).toHaveLength(3);
  });

  it('标题文字含 `/`、`#`:拼出的 id 不与别的行相撞', () => {
    const o = parseMarkdownSymbols(['# x', '## y', '# x#0/## y'].join('\n'));
    const { rows, indexOf } = buildOutlineRows(o.roots, { collapsed: NONE, filter: '', sortBy: 'position' });
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.id)).size).toBe(3);
    expect(indexOf.size).toBe(3);
    // 标题里有孤立代理(`&#xD800;`)也不抛
    const lone = parseMarkdownSymbols(['# a &#xD800; b', '## c'].join('\n'));
    expect(buildOutlineRows(lone.roots, { collapsed: NONE, filter: '', sortBy: 'position' }).rows).toHaveLength(2);
  });

  it('折叠:子孙隐藏,本行 expanded=false', () => {
    const zeta = buildOutlineRows(outline.roots, { collapsed: NONE, filter: '', sortBy: 'position' }).rows[0]!.id;
    const { rows } = buildOutlineRows(outline.roots, { collapsed: new Set([zeta]), filter: '', sortBy: 'position' });
    expect(names(rows)).toEqual(['1:Zeta', '1:Delta', '2:beta']);
    expect(rows[0]!.expanded).toBe(false);
  });

  it('按名称:同级按标题文字自然序(不分大小写)', () => {
    const { rows } = buildOutlineRows(outline.roots, { collapsed: NONE, filter: '', sortBy: 'name' });
    expect(names(rows)).toEqual(['1:Delta', '2:beta', '1:Zeta', '2:Alpha', '2:beta', '3:gamma']);
  });

  // 第 312 轮 B2:VSCode documentSymbolsTree compareByName = Intl.Collator(undefined, { numeric: true })(默认区分大小写 / 重音)
  // 比较带 `#` 前缀的 symbol.name,打平按位置
  it('按名称:照 VSCode 比较带 `#` 的名称(同级里浅的标题在前)、数字按数值、区分大小写,打平按位置', () => {
    const src = ['# Root', '### alpha', '## zeta', '## B', '## b', '## Item 10', '## Item 9', '## b'].join('\n');
    const { rows } = buildOutlineRows(parseMarkdownSymbols(src).roots, { collapsed: NONE, filter: '', sortBy: 'name' });
    expect(rows.map((r) => `${r.symbol.name}@${r.symbol.line}`)).toEqual([
      '# Root@1',
      '## b@5',
      '## b@8',
      '## B@4',
      '## Item 9@7',
      '## Item 10@6',
      '## zeta@3',
      '### alpha@2',
    ]);
  });

  // 下标按符号名(`### gamma`;VSCode 大纲按 symbol.name 匹配)
  it('过滤:只留命中项及其上级;命中下标标在符号名上', () => {
    const { rows } = buildOutlineRows(outline.roots, { collapsed: NONE, filter: 'gam', sortBy: 'position' });
    expect(names(rows)).toEqual(['1:Zeta', '2:beta', '3:gamma']);
    expect(rows.map((r) => r.matches)).toEqual([null, null, [4, 5, 6]]);
    // 按级别筛:`##` 命中二级及以下;`## gam` 命中 `### gamma`
    expect(names(buildOutlineRows(outline.roots, { collapsed: NONE, filter: '###', sortBy: 'position' }).rows)).toEqual(['1:Zeta', '2:beta', '3:gamma']);
    expect(names(buildOutlineRows(outline.roots, { collapsed: NONE, filter: '## gam', sortBy: 'position' }).rows)).toEqual(['1:Zeta', '2:beta', '3:gamma']);
    expect(rows[1]!.hasChildren && rows[1]!.expanded).toBe(true);
    expect(buildOutlineRows(outline.roots, { collapsed: NONE, filter: 'zzz', sortBy: 'position' }).rows).toEqual([]);
  });

  // 第 160 轮 B2:VSCode 过滤期间照常折叠(过滤开始时展开全部是调用方传入的临时状态,见 outline-store filtering)
  it('过滤:按传入的折叠状态折叠(过滤期间的折叠当场可见)', () => {
    const zeta = buildOutlineRows(outline.roots, { collapsed: NONE, filter: '', sortBy: 'position' }).rows[0]!.id;
    const { rows } = buildOutlineRows(outline.roots, { collapsed: new Set([zeta]), filter: 'gam', sortBy: 'position' });
    expect(names(rows)).toEqual(['1:Zeta']);
    expect(rows[0]!.hasChildren && !rows[0]!.expanded).toBe(true);
  });

  // VSCode 大纲 fuzzyScore 选最高分对齐:连续命中优先,不取每个字符最早出现处
  it('过滤:高亮落在最优匹配(连续)上,而不是每个字符最早出现处', () => {
    const tr = parseMarkdownSymbols('## Installation\n## Settings');
    expect(buildOutlineRows(tr.roots, { collapsed: NONE, filter: 'lat', sortBy: 'position' }).rows[0]!.matches).toEqual([9, 10, 11]);
    expect(buildOutlineRows(tr.roots, { collapsed: NONE, filter: 'tin', sortBy: 'position' }).rows[1]!.matches).toEqual([6, 7, 8]);
  });

  it('过滤:标题含小写化改变长度的 İ 仍命中并按原文下标高亮(此前命中但取不到下标 → 被滤掉)', () => {
    const tr = parseMarkdownSymbols('# İstanbul\n# Other');
    const { rows } = buildOutlineRows(tr.roots, { collapsed: NONE, filter: 'stan', sortBy: 'position' });
    expect(names(rows)).toEqual(['1:İstanbul']);
    expect(rows[0]!.matches).toEqual([3, 4, 5, 6]);
  });
});

describe('跟随光标', () => {
  it('当前节的可见行;被折叠时落在最近的可见祖先;无当前节 → -1', () => {
    const open = buildOutlineRows(outline.roots, { collapsed: NONE, filter: '', sortBy: 'position' });
    expect(rowIndexOfOrdinal(open, 2)).toBe(2); // gamma
    const collapsed = buildOutlineRows(outline.roots, { collapsed: new Set([open.rows[0]!.id]), filter: '', sortBy: 'position' });
    expect(rowIndexOfOrdinal(collapsed, 2)).toBe(0); // gamma 折叠在 Zeta 下
    expect(rowIndexOfOrdinal(open, -1)).toBe(-1);
  });

  it('当前节的上级(由近到远,跟随光标据此展开);顶层 / 无 → 空', () => {
    const open = buildOutlineRows(outline.roots, { collapsed: NONE, filter: '', sortBy: 'position' });
    expect(ancestorIdsOfOrdinal(open, 2)).toEqual([open.rows[1]!.id, open.rows[0]!.id]); // gamma → beta → Zeta
    expect(ancestorIdsOfOrdinal(open, 0)).toEqual([]);
    expect(ancestorIdsOfOrdinal(open, -1)).toEqual([]);
  });
});

describe('树键盘', () => {
  const { rows } = buildOutlineRows(outline.roots, { collapsed: NONE, filter: '', sortBy: 'position' });
  it('↑↓ / Home / End 移动(到头不循环);无活动行时 ↓ 到第一行', () => {
    expect(outlineKeyAction(rows, -1, 'ArrowDown')).toEqual({ kind: 'move', index: 0 });
    expect(outlineKeyAction(rows, 0, 'ArrowDown')).toEqual({ kind: 'move', index: 1 });
    expect(outlineKeyAction(rows, 5, 'ArrowDown')).toEqual({ kind: 'move', index: 5 });
    expect(outlineKeyAction(rows, 0, 'ArrowUp')).toEqual({ kind: 'move', index: 0 });
    expect(outlineKeyAction(rows, 3, 'Home')).toEqual({ kind: 'move', index: 0 });
    expect(outlineKeyAction(rows, 0, 'End')).toEqual({ kind: 'move', index: 5 });
  });

  it('→ 展开 / 进第一个子项;← 折叠 / 回上级;叶子 → 无动作', () => {
    expect(outlineKeyAction(rows, 0, 'ArrowRight')).toEqual({ kind: 'move', index: 1 });
    expect(outlineKeyAction(rows, 2, 'ArrowRight')).toBeNull();
    expect(outlineKeyAction(rows, 0, 'ArrowLeft')).toEqual({ kind: 'toggle', id: rows[0]!.id, expand: false });
    expect(outlineKeyAction(rows, 2, 'ArrowLeft')).toEqual({ kind: 'move', index: 1 });
    const folded = buildOutlineRows(outline.roots, { collapsed: new Set([rows[0]!.id]), filter: '', sortBy: 'position' }).rows;
    expect(outlineKeyAction(folded, 0, 'ArrowRight')).toEqual({ kind: 'toggle', id: rows[0]!.id, expand: true });
    expect(outlineKeyAction(folded, 0, 'ArrowLeft')).toBeNull(); // 顶层且已折叠
  });

  it('Enter 打开当前行;空格:叶子打开、有子项切换展开 / 折叠(VSCode list.toggleExpand);其它键无动作;空树无动作', () => {
    expect(outlineKeyAction(rows, 3, 'Enter')).toEqual({ kind: 'open', index: 3 });
    expect(outlineKeyAction(rows, 0, 'Enter')).toEqual({ kind: 'open', index: 0 });
    expect(outlineKeyAction(rows, 3, ' ')).toEqual({ kind: 'open', index: 3 });
    expect(outlineKeyAction(rows, 0, ' ')).toEqual({ kind: 'toggle', id: rows[0]!.id, expand: false });
    const folded = buildOutlineRows(outline.roots, { collapsed: new Set([rows[0]!.id]), filter: '', sortBy: 'position' }).rows;
    expect(outlineKeyAction(folded, 0, ' ')).toEqual({ kind: 'toggle', id: rows[0]!.id, expand: true });
    expect(outlineKeyAction(rows, 3, 'a')).toBeNull();
    expect(outlineKeyAction([], 0, 'ArrowDown')).toBeNull();
  });
});
