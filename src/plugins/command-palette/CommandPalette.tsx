// 命令面板 UI(M-Plugin v1.6 + V2 增强 2026-05)。
// 订阅 CommandRegistry → fuzzy 过滤 → design Modal 渲染列表。
// ↑↓ 选中,Enter 执行,Esc / 点遮罩关闭(Modal 内置)。
//
// V2:
// - CommandSpec 加 category 显示前缀(VSCode 同款 `Settings: Open`)
// - fuzzy 匹配与显示一致的「category: title」
// - 空 query 时 recent(localStorage 持久化,最多 50 条)全部置顶,其余按「分类: 标题」排序、开发者分类最后;有 query 时命中项里最近执行过的在前
// - execute 后 record 进 recent
// - 本地化界面同时按英文原名匹配(VSCode commandAlias),只命中英文时行尾显示英文名

import { useCallback, useMemo } from 'react';
import { useFollowSelectedItem } from '../picker/use-follow-selected-item';
import { flushSync } from 'react-dom';
import { usePickerList } from '../picker/use-picker-list';
import { focusPickerInput } from '../picker/picker-dialog-focus';
import { pickerRowClassName, pickerRowSecondaryClassName } from '../picker/picker-row';
import { PickerVisibleCount } from '../picker/picker-visible-count';
import { Input, KeyCap, Modal } from '@/design';
import { useRegistry } from '../registries/useRegistry';
import {
  isCommandAvailable,
  type CommandRegistry,
  type CommandSpec,
} from '../registries/CommandRegistry';
import { useCommandPaletteStore } from './store';
import { fuzzyFilter, fuzzyMatchIndices } from './fuzzy';
import { matchesWordFilter, wordFilterIndices } from './word-filter';
import { toLowerSameLength } from '@/lib/fuzzy-scorer';
import { highlightMatches } from '../picker/highlight-matches';
import { useRecentCommandsStore, type RecentEntry } from './recent';
import { formatHotkeyParts, detectPlatform, type Platform } from './format-hotkey';
import { useKeybindingsStore } from '../keybindings/keybindings-store';
import { useTWithFallback, useT, useLocale, englishWithFallback } from '@/i18n';
import { runRegisteredCommand } from '@/lib/run-contributed-action';
import { lowerIfNeeded } from '../../../electron/shared/lower-if-needed';
import { isSortedBy } from '@/lib/is-sorted-by';
import { MAX_SEARCH_QUERY_LEN, normalizeSearchQuery } from '@/lib/search-query';
import { displayedCommandHotkey } from '@/lib/hotkey-label';

// module 顶层一次,renderer 生命周期内不会切平台
const PLATFORM = detectPlatform();

/** 渲染中间体:已 localize 的 title/category（topic-19 P1-2）。 */
export interface DisplayCommand {
  readonly cmd: CommandSpec;
  readonly displayTitle: string;
  readonly displayCategory: string;
  /** 预计算的 effective hotkey 段(打磨 R28:从每行 render 移到命令/overrides 变化时). */
  readonly hotkeyParts: readonly string[];
  /** fuzzyFilter 用的预小写 target,随 title/category/locale 变化重算. */
  readonly matchSourceLower: string;
  /**
   * 英文原名(`Category: Title`;VSCode commandAlias):仅非英文界面且与本地化文本不同时有值。只命中它时行尾显示。
   */
  readonly aliasLabel?: string;
  /** 英文原名的预小写匹配源(同 matchSourceLower 的拼法)。 */
  readonly aliasSourceLower?: string;
  /** 搜索关键词(CommandSpec.keywordsKey,当前语言 + 英文)的预小写文本;无关键词 → undefined。 */
  readonly keywordsLower?: string;
}

/**
 * 匹配源原文(未小写):与行显示一致的 `分类: 标题`(VSCode commandsQuickAccess label `{0}: {1}`,别名同),无分类时只有标题 ——
 * 照显示输入「Preferences: Open Settings」即可命中。打分(matchSourceLower)、英文别名与行内高亮共用这一拼法。
 */
function joinMatchSource(category: string, title: string): string {
  return category ? `${category}: ${title}` : title;
}

function matchSourceLower(d: DisplayCommand): string {
  return d.matchSourceLower;
}

type TranslateWithFallback = (key: string | undefined, fallback: string) => string;

const EMPTY_DISPLAY_COMMANDS: DisplayCommand[] = [];
const EMPTY_RECENT_COMMAND_IDS: string[] = [];
const EMPTY_HOTKEY_PARTS: readonly string[] = [];

/**
 * @param english 非英文界面传英文取词(englishWithFallback):另算英文原名作别名匹配;英文界面不传。
 */
export function buildDisplayCommands(
  allCommands: readonly CommandSpec[],
  tk: TranslateWithFallback,
  platform: Platform,
  overrides: Readonly<Record<string, string>> = {},
  english?: TranslateWithFallback,
): DisplayCommand[] {
  if (allCommands.length === 0) return EMPTY_DISPLAY_COMMANDS;
  const out = new Array<DisplayCommand>(allCommands.length);
  for (let i = 0; i < allCommands.length; i++) {
    const cmd = allCommands[i]!;
    // 保留键上的绑定不显示(按下是 picker);转到文件… 显示 ⌘P。主键冲突落败(按下执行的是胜出命令;设置页标「冲突」,
    // 同一张分发表判定)→ 显示仍生效的附加默认键,都落败不显示。
    const effective = displayedCommandHotkey(cmd, allCommands, platform, overrides);
    const displayTitle = tk(cmd.titleKey, cmd.title);
    const displayCategory = tk(cmd.categoryKey, cmd.category ?? '');
    const source = joinMatchSource(displayCategory, displayTitle);
    let aliasLabel: string | undefined;
    let aliasSourceLower: string | undefined;
    if (english) {
      const enTitle = english(cmd.titleKey, cmd.title);
      const enCategory = english(cmd.categoryKey, cmd.category ?? '');
      const enSource = joinMatchSource(enCategory, enTitle);
      if (enSource !== source) {
        aliasLabel = enSource;
        aliasSourceLower = lowerIfNeeded(enSource);
      }
    }
    const keywords = cmd.keywordsKey
      ? `${tk(cmd.keywordsKey, '')} ${english ? english(cmd.keywordsKey, '') : ''}`.trim()
      : '';
    out[i] = {
      cmd,
      displayTitle,
      displayCategory,
      hotkeyParts: effective ? formatHotkeyParts(effective, platform) : EMPTY_HOTKEY_PARTS,
      // 打磨 R54:配合 fuzzyFilter(getStrLower),搜索输入变化时不再逐命令
      // 对 displayCategory/title 组成的 target 重复 toLowerCase。
      matchSourceLower: lowerIfNeeded(source),
      ...(aliasLabel === undefined ? {} : { aliasLabel, aliasSourceLower }),
      ...(keywords === '' ? {} : { keywordsLower: lowerIfNeeded(keywords) }),
    };
  }
  return out;
}

const NO_ALIAS_HITS: ReadonlySet<DisplayCommand> = new Set();

export interface CommandSearchResult {
  readonly matches: readonly DisplayCommand[];
  /** 只靠英文原名命中的项(行尾显示英文名)。 */
  readonly aliasHits: ReadonlySet<DisplayCommand>;
}

function aliasSourceLower(d: DisplayCommand): string {
  return d.aliasSourceLower!;
}

/**
 * 关键词命中(keywordsKey):查询按空白拆词,每个词都是关键词文本的子串(同设置搜索按词匹配;不用 fuzzy —— 子序列在一串同义词里
 * 几乎总能凑出来)。
 */
function matchesKeywords(d: DisplayCommand, words: readonly string[]): boolean {
  const keywords = d.keywordsLower;
  if (keywords === undefined || words.length === 0) return false;
  for (const w of words) if (!keywords.includes(w)) return false;
  return true;
}

/** 本地化或英文原名匹配源是否真命中(连续子串 / 按词首;VSCode WORD_FILTER),而非只是宽松子序列凑出来的。 */
function isWordHit(d: DisplayCommand, qLower: string): boolean {
  return (
    matchesWordFilter(qLower, d.matchSourceLower) ||
    (d.aliasSourceLower !== undefined && matchesWordFilter(qLower, d.aliasSourceLower))
  );
}

/**
 * 真命中(连续子串 / 按词首,VSCode WORD_FILTER)的排在只靠宽松子序列凑出来的前面,各自保持打分顺序。子序列打分只看每个字符最早
 * 出现的位置:「set」在「Selection: Add Cursor Above」得分高于连续命中的「Preferences: Open Settings」。VSCode 只留 WORD_FILTER 命中项。
 */
function wordHitsFirst(
  items: readonly DisplayCommand[],
  qLower: string,
): readonly DisplayCommand[] {
  if (qLower === '' || items.length < 2) return items;
  const weak: DisplayCommand[] = [];
  const out: DisplayCommand[] = [];
  for (const d of items) (isWordHit(d, qLower) ? out : weak).push(d);
  if (weak.length === 0 || out.length === 0) return items;
  for (const d of weak) out.push(d);
  return out;
}

/**
 * 最近执行过且真命中的命令提到前面(越近越前),其余保持原序;没有这样的项 → 原样返回入参。
 * VSCode commandsQuickAccess 过滤后排序:`commandsHistory.peek` 有值的在前、计数大(更近)的在前 —— 但它只留 WORD_FILTER
 * 命中的项;这里过滤用宽松子序列,只靠子序列弱命中的最近命令不提前(否则「save」会把 Add Cursor Above 顶到 File: Save 前)。
 */
function recentFirst(
  items: readonly DisplayCommand[],
  recentIds: readonly string[],
  qLower: string,
): readonly DisplayCommand[] {
  if (recentIds.length === 0 || items.length < 2) return items;
  let recent: { d: DisplayCommand; rank: number }[] | null = null;
  for (const d of items) {
    const rank = recentIds.indexOf(d.cmd.id);
    if (rank >= 0 && isWordHit(d, qLower)) (recent ??= []).push({ d, rank });
  }
  if (recent === null) return items;
  recent.sort((a, b) => a.rank - b.rank);
  const promoted = new Set(recent.map((r) => r.d));
  const out = [...promoted];
  for (const d of items) if (!promoted.has(d)) out.push(d);
  return out;
}

/**
 * 先按本地化文本 fuzzy,再对其余带英文原名的项按英文 fuzzy,英文命中排在本地化命中之后;两者中最近执行过的(recentIds,最新在前)
 * 提到最前(VSCode 同);最后是只靠搜索关键词命中的项(同 VSCode 的 tf-idf 相似命令,不受历史影响,总在最后)。
 */
export function searchDisplayCommands(
  items: readonly DisplayCommand[],
  query: string,
  recentIds: readonly string[] = EMPTY_RECENT_COMMAND_IDS,
): CommandSearchResult {
  const qHit = lowerIfNeeded(query.trim());
  const local = wordHitsFirst(fuzzyFilter(items, query, matchSourceLower), qHit);
  let rest: DisplayCommand[] | null = null;
  let localSet: Set<DisplayCommand> | null = null;
  for (const d of items) {
    if (d.aliasSourceLower === undefined) continue;
    localSet ??= new Set(local);
    if (!localSet.has(d)) (rest ??= []).push(d);
  }
  const fuzzyAlias =
    rest === null ? [] : wordHitsFirst(fuzzyFilter(rest, query, aliasSourceLower), qHit);
  const trimmedQuery = query.trim();
  // 子序列要求分隔符字面一致;VSCode WORD_FILTER(matchesWords)把各分隔符视为等价:`file-save` / `file  save` 命中「File: Save」。
  // 两者都没命中、按词命中的补在后面(VSCode 只用 WORD_FILTER)
  const qWords = lowerIfNeeded(trimmedQuery);
  let viaWords: DisplayCommand[] | null = null;
  if (qWords !== '') {
    let hit: Set<DisplayCommand> | null = null;
    for (const d of items) {
      if (!isWordHit(d, qWords)) continue;
      hit ??= new Set([...local, ...fuzzyAlias]);
      if (!hit.has(d)) (viaWords ??= []).push(d);
    }
  }
  // 本地化文本只是弱子序列命中、英文原名真命中的(「mo」→ Markdown: 切换到编辑模式 = Edit Mode)也算靠英文命中:行尾显示英文名
  const aliasOnly = (d: DisplayCommand): boolean =>
    d.aliasSourceLower !== undefined &&
    !matchesWordFilter(qWords, d.matchSourceLower) &&
    matchesWordFilter(qWords, d.aliasSourceLower);
  const viaAlias =
    qWords === ''
      ? fuzzyAlias
      : [...fuzzyAlias, ...local.filter(aliasOnly), ...(viaWords ?? []).filter(aliasOnly)];
  // 三组拼起来再整体把真命中提前:各组内各自划分时,本地化文本的弱命中压在英文原名的真命中上(「rw」→ Markdown: … 在 Reload Window 前)
  const labelMatches = wordHitsFirst(
    viaWords === null
      ? fuzzyAlias.length === 0
        ? local
        : [...local, ...fuzzyAlias]
      : [...local, ...fuzzyAlias, ...viaWords],
    qWords,
  );
  const words = trimmedQuery === '' ? [] : lowerIfNeeded(trimmedQuery).split(/\s+/);
  let viaKeywords: DisplayCommand[] | null = null;
  if (words.length > 0) {
    let matched: Set<DisplayCommand> | null = null;
    for (const d of items) {
      if (!matchesKeywords(d, words)) continue;
      matched ??= new Set(labelMatches);
      if (!matched.has(d)) (viaKeywords ??= []).push(d);
    }
  }
  const labelHits = recentFirst(
    labelMatches.length === local.length ? local : labelMatches,
    recentIds,
    lowerIfNeeded(trimmedQuery),
  );
  if (viaAlias.length === 0 && viaKeywords === null)
    return { matches: labelHits, aliasHits: NO_ALIAS_HITS };
  return {
    matches: viaKeywords === null ? labelHits : [...labelHits, ...viaKeywords],
    aliasHits: viaAlias.length === 0 ? NO_ALIAS_HITS : new Set(viaAlias),
  };
}

export function buildRecentCommandIds(recentList: readonly RecentEntry[]): string[] {
  if (recentList.length === 0) return EMPTY_RECENT_COMMAND_IDS;
  const out = new Array<string>(recentList.length);
  for (let i = 0; i < recentList.length; i++) {
    out[i] = recentList[i]!.id;
  }
  return out;
}

/** 开发者分类(VSCode Categories.Developer;按英文 fallback 分类判断,本地化后文本各异)。 */
function isDeveloperCommand(d: DisplayCommand): boolean {
  return d.cmd.category === 'Developer';
}

/**
 * 空 query 时未执行过的命令的顺序(VSCode commandsQuickAccess 排序末段):开发者分类排在其余之后,其余按完整 label
 *「分类: 标题」localeCompare。
 */
export function byPaletteLabel(a: DisplayCommand, b: DisplayCommand): number {
  const devA = isDeveloperCommand(a);
  if (devA !== isDeveloperCommand(b)) return devA ? 1 : -1;
  return joinMatchSource(a.displayCategory, a.displayTitle).localeCompare(
    joinMatchSource(b.displayCategory, b.displayTitle),
  );
}

/** 按 byPaletteLabel 排序;已有序时原样返回入参(不拷贝、不排序)。 */
function sortedByPaletteLabel(items: readonly DisplayCommand[]): DisplayCommand[] {
  if (isSortedBy(items, byPaletteLabel)) return items as DisplayCommand[];
  const out = new Array<DisplayCommand>(items.length);
  for (let i = 0; i < items.length; i++) out[i] = items[i]!;
  out.sort(byPaletteLabel);
  return out;
}

function findRecentCommandIndex(items: readonly DisplayCommand[], recentId: string): number {
  for (let i = 0; i < items.length; i++) {
    if (items[i]!.cmd.id === recentId) return i;
  }
  return -1;
}

function findRecentRank(recentIds: readonly string[], id: string): number {
  for (let i = recentIds.length - 1; i >= 0; i--) {
    if (recentIds[i] === id) return i;
  }
  return -1;
}

/**
 * 空 query 时:命令历史(最多 MAX_RECENT 条,同 VSCode commandsHistory 默认 50)里的命令全部置顶、越近越前(当前不可用 / 已注销的
 * 不在 items 里,自然跳过、不占名额),其余按 byPaletteLabel。
 */
export function sortByRecent(
  items: readonly DisplayCommand[],
  recentIds: readonly string[],
): DisplayCommand[] {
  if (items.length === 0) return EMPTY_DISPLAY_COMMANDS;
  if (items.length === 1) return items as DisplayCommand[];
  if (recentIds.length === 0) {
    return sortedByPaletteLabel(items);
  }
  if (recentIds.length === 1) {
    const recentId = recentIds[0]!;
    const recentIndex = findRecentCommandIndex(items, recentId);
    if (recentIndex < 0) {
      return sortedByPaletteLabel(items);
    }
    const recent = items[recentIndex]!;
    const others = new Array<DisplayCommand>(items.length - 1);
    let otherCount = 0;
    for (let i = 0; i < items.length; i++) {
      if (i !== recentIndex) others[otherCount++] = items[i]!;
    }
    others.length = otherCount;
    if (otherCount > 1 && !isSortedBy(others, byPaletteLabel)) {
      others.sort(byPaletteLabel);
    }
    const out = new Array<DisplayCommand>(items.length);
    let count = 0;
    out[count++] = recent;
    for (const d of others) {
      out[count++] = d;
    }
    out.length = count;
    return out;
  }

  let recent: Array<DisplayCommand | undefined> | null = null;
  let others: DisplayCommand[] | null = null;
  let otherCount = 0;
  for (let i = 0; i < items.length; i++) {
    const d = items[i]!;
    const rank = findRecentRank(recentIds, d.cmd.id);
    if (rank < 0) {
      if (others !== null) others[otherCount++] = d;
      continue;
    }
    if (recent === null) {
      recent = new Array<DisplayCommand | undefined>(recentIds.length);
    }
    recent[rank] = d;
    if (others === null) {
      others = new Array<DisplayCommand>(items.length);
      for (let j = 0; j < i; j++) others[j] = items[j]!;
      otherCount = i;
    }
  }
  if (others === null) {
    return sortedByPaletteLabel(items);
  }
  others.length = otherCount;
  if (otherCount > 1 && !isSortedBy(others, byPaletteLabel)) {
    others.sort(byPaletteLabel);
  }
  const out = new Array<DisplayCommand>(items.length);
  let count = 0;
  if (recent !== null) {
    for (const d of recent) {
      if (d) out[count++] = d;
    }
  }
  for (const d of others) {
    out[count++] = d;
  }
  out.length = count;
  return out;
}

interface CommandPaletteProps {
  readonly commands: CommandRegistry;
}

/**
 * 轻量 shell(打磨 R32):CommandPalette 常驻挂在 App 顶层。外层只订阅 isOpen/close
 * 并渲染 Modal,**仅 isOpen 时才挂载 CommandPaletteBody** —— 关闭状态下不再为不可见
 * 列表订阅 commands/recent/overrides/locale 或重算 display/filter/sort。命令注册、
 * 切语言、改快捷键、recent 更新在面板关闭时不再触发任何派生。
 */

/**
 * 匹配源小写后变长('İ' → 'i' + U+0307)时的高亮:查询与目标都按整串小写(与过滤同一口径,VSCode 过滤与高亮同一套小写)算
 * 命中下标,再按逐字符的小写长度映射回原文下标。
 */
function lowerHighlightToSource(
  query: string,
  source: string,
  sourceLower: string,
): number[] | null {
  const toSource: number[] = [];
  for (let i = 0; i < source.length; ) {
    const ch = String.fromCodePoint(source.codePointAt(i)!);
    const n = ch.toLowerCase().length;
    for (let k = 0; k < n; k++) toSource.push(n === ch.length ? i + k : i);
    i += ch.length;
  }
  if (toSource.length !== sourceLower.length) return null;
  const hit =
    wordFilterIndices(lowerIfNeeded(query.trim()), sourceLower) ??
    fuzzyMatchIndices(lowerIfNeeded(query), sourceLower, sourceLower);
  // 整串小写上算不出(过滤按逐码元小写命中:查询的 'İ' 当 'i' 对上标题别处的普通 i)→ 按逐码元对齐的小写算(下标即原文)
  if (hit === null)
    return (
      wordFilterIndices(toLowerSameLength(query.trim()), toLowerSameLength(source)) ??
      fuzzyMatchIndices(query, source)
    );
  return [...new Set(hit.map((x) => toSource[x]!))];
}

export function CommandPalette({ commands }: CommandPaletteProps) {
  const isOpen = useCommandPaletteStore((s) => s.isOpen);
  const close = useCommandPaletteStore((s) => s.close);
  if (!isOpen) return null;
  return <CommandPaletteDialog commands={commands} close={close} />;
}

interface CommandPaletteDialogProps extends CommandPaletteProps {
  readonly close: () => void;
}

function CommandPaletteDialog({ commands, close }: CommandPaletteDialogProps) {
  const t = useT(); // a11y(A13):给无标题 dialog 命名
  return (
    <Modal
      visible
      onFocus={focusPickerInput}
      onClose={close}
      size="md"
      placement="top"
      className="!p-0 !rounded-md"
      // a11y(A13):无可见标题的 dialog → 用 aria-label 给屏幕阅读器命名(复用 placeholder key)。
      aria-label={t('command_palette.placeholder')}
    >
      <CommandPaletteBody commands={commands} />
    </Modal>
  );
}

const commandKeyOf = (d: DisplayCommand): string => d.cmd.id;
const selectCommandIndex = (selectedIndex: number): void =>
  useCommandPaletteStore.setState({ selectedIndex });

function CommandPaletteBody({ commands }: CommandPaletteProps) {
  const query = useCommandPaletteStore((s) => s.query);
  const selectedIndex = useCommandPaletteStore((s) => s.selectedIndex);
  const close = useCommandPaletteStore((s) => s.close);
  const setQuery = useCommandPaletteStore((s) => s.setQuery);
  const moveSelection = useCommandPaletteStore((s) => s.moveSelection);
  const clampSelection = useCommandPaletteStore((s) => s.clampSelection);

  const registered = useRegistry(commands);
  // 只列当前可用的命令(VSCode:命令面板按 precondition 过滤),打开面板时求值
  const allCommands = useMemo(() => registered.filter(isCommandAvailable), [registered]);
  const recentList = useRecentCommandsStore((s) => s.list);
  const recordRecent = useRecentCommandsStore((s) => s.record);
  const recentIds = useMemo(() => buildRecentCommandIds(recentList), [recentList]);
  // 订阅 overrides:用户改 hotkey 时 displayCommands 重算 hotkeyParts(打磨 R28:
  // 之前只为触发 re-render、行内逐行读 store;现把 overrides 接住进 deps,
  // hotkeyParts 在命令/overrides 变化时一次性预计算)。
  const overrides = useKeybindingsStore((s) => s.overrides);
  const tk = useTWithFallback();
  const t = useT();
  // locale 失效键(打磨 R31):useTWithFallback 返回函数 identity 稳定,切语言只重渲
  // 不会让下面的 memo 重算 → 标题/分类/搜索源会停留旧语言。用 locale 值驱动重算。
  const locale = useLocale();
  const placeholderLabel = t('command_palette.placeholder');
  const effectiveQuery = normalizeSearchQuery(query);

  // 先 localize 成 DisplayCommand,再 filter/sort(P1-2: 按显示文本搜索/排序)。
  // hotkeyParts 用 effective(含 user override)预计算,行渲染只读它(R28)。
  const displayCommands = useMemo<readonly DisplayCommand[]>(() => {
    // locale 也作 deps:tk 内部按 locale 翻译,切语言须重算;非英文界面另算英文原名供匹配。
    return buildDisplayCommands(
      allCommands,
      tk,
      PLATFORM,
      overrides,
      locale === 'en' ? undefined : englishWithFallback,
    );
  }, [allCommands, tk, overrides, locale]);

  const { matches: filtered, aliasHits } = useMemo<CommandSearchResult>(() => {
    if (effectiveQuery) {
      // 有 query → fuzzy 匹配 displayCategory + displayTitle(非英文界面再按英文原名),最近执行过的在前
      return searchDisplayCommands(displayCommands, effectiveQuery, recentIds);
    }
    // 空 query → recent 置顶 + 其余按 displayTitle 字母序
    return { matches: sortByRecent(displayCommands, recentIds), aliasHits: NO_ALIAS_HITS };
  }, [displayCommands, effectiveQuery, recentIds]);

  // 面板开着时列表变了(插件加载 / 停用注册、注销命令,最近使用跨窗同步)→ 选中项跟着原来那条命令(此前只按下标记:Enter 执行的是另一条)
  // 传输入原文:任何输入(含只改首尾空白)都把选中项重置回第一项,hook 据此不再跟着输入前选的
  useFollowSelectedItem(filtered, query, selectedIndex, commandKeyOf, selectCommandIndex);

  // 虚拟化列表(打磨 R48,复用 QuickOpen R25 模式):filtered 仍是逻辑全集,但只
  // 渲染可视行,插件命令增多时打开/搜索/键盘移动不再 reconcile 全列表。
  const execute = useCallback(
    (d: DisplayCommand) => {
      // 先同步关掉面板(Modal 卸载清理时同步把焦点还给打开前的元素),再执行:同 VSCode Quick Input 先 hide 还焦点再 run ——
      // 切换终端 / 聚焦下一部分 / 显示资源管理器等按焦点判断的命令看到的是打开面板前的焦点,与按快捷键结果一致(同 QuickOpen)。
      flushSync(close);
      recordRecent(d.cmd.id);
      // 命令抛错经 runContributedAction 弹 error toast(显示 localize 后的 title),
      // 不再只 console.warn —— 面板已关,旧实现下用户看不到任何失败反馈。见第二十一轮 P1-AX。
      // race(R51):按 id 从 live registry 重查再执行,而非调列表项缓存的 d.cmd.fn()。命令被插件
      // disable/reload unregister 后,filtered 快照仍持旧 CommandSpec;重查使死命令静默忽略。
      runRegisteredCommand(commands, d.cmd.id, d.displayTitle);
    },
    [close, recordRecent, commands],
  );

  // 列表机制(virtualizer / 越界钳制 / 滚动跟随 / 键盘导航 / ARIA)走共享 usePickerList。
  const { scrollRef, virtualItems, comboboxProps, listboxProps, getOptionProps } = usePickerList({
    idPrefix: 'command-palette',
    count: filtered.length,
    selectedIndex,
    rowHeight: 30, // li: py-1.5 text-xs ≈ 30px
    overscan: 10,
    moveSelection,
    clampSelection,
    onEnter: (index) => {
      const d = filtered[index];
      if (d) execute(d);
    },
  });
  const emptyText =
    allCommands.length === 0 ? t('command_palette.empty') : t('command_palette.no_match');

  return (
    <div className="flex flex-col">
      <div className="border-b border-line p-2">
        <Input
          size="sm"
          // 初始焦点用 data-autofocus(Modal 打开时先记下打开前焦点再同步聚焦它),不用 React autoFocus:后者早于
          // Modal 记录就聚焦,记下的「打开前焦点」变成本输入框,Esc 关闭后焦点掉到 body。
          data-autofocus
          // a11y(A1):placeholder 不是稳定可访问名(部分 AT 不读 / 输入后消失)。补
          // aria-label 复用同一 placeholder key,给屏幕阅读器稳定的「命令搜索框」名称。
          aria-label={placeholderLabel}
          {...comboboxProps}
          placeholder={placeholderLabel}
          value={query}
          maxLength={MAX_SEARCH_QUERY_LEN}
          onChange={(e) => setQuery(e.target.value)}
        />
        <PickerVisibleCount count={filtered.length} emptyText={emptyText} />
      </div>
      <div ref={scrollRef} className="max-h-[min(360px,calc(100vh-8rem))] overflow-y-auto py-1">
        {filtered.length === 0 ? (
          // 只静态显示;读屏经上方常驻结果计数播报(与内容同次出现的 live region 多数读屏不播)。
          <div className="px-3 py-4 text-center text-xs text-fg-dim">{emptyText}</div>
        ) : (
          <ul {...listboxProps} aria-label={t('command_palette.list_aria')}>
            {virtualItems.map((vRow) => {
              const idx = vRow.index;
              const d = filtered[idx]!;
              const alias = aliasHits.has(d) ? d.aliasLabel : undefined;
              // 命中字符高亮(VSCode):匹配源是「分类: 标题」,分类连冒号段 [0, n + 1)、标题段从 n + 2 起。只靠英文原名命中的行
              // 显示的本地化文本里没有命中字符 → 不高亮(行尾英文名只说明为何命中)。只为可见行计算。
              // 先按词命中的下标(VSCode labelHighlights = WORD_FILTER,连续子串优先:`set` 标 Settings 的 Set),没有再用子序列的
              // 下标按原文:匹配源小写后变长('İ' → 'i' + U+0307)时仍在整串小写上算(与过滤同一口径),再映射回原文下标
              const source =
                effectiveQuery && alias === undefined
                  ? joinMatchSource(d.displayCategory, d.displayTitle)
                  : '';
              const hl =
                effectiveQuery && alias === undefined
                  ? d.matchSourceLower.length === source.length
                    ? (wordFilterIndices(
                        lowerIfNeeded(effectiveQuery.trim()),
                        d.matchSourceLower,
                      ) ?? fuzzyMatchIndices(effectiveQuery, source, d.matchSourceLower))
                    : lowerHighlightToSource(effectiveQuery, source, d.matchSourceLower)
                  : null;
              const titleOffset = d.displayCategory ? d.displayCategory.length + 2 : 0;
              return (
                <li
                  key={d.cmd.id}
                  {...getOptionProps(vRow)}
                  // selectedIndex 跟键盘走;鼠标 hover 用独立的 hover:bg-hover/50
                  className={pickerRowClassName(idx === selectedIndex)}
                  onClick={() => execute(d)}
                >
                  {d.displayCategory && (
                    <span
                      className={`shrink-0 ${pickerRowSecondaryClassName(idx === selectedIndex)}`}
                    >
                      {highlightMatches(`${d.displayCategory}:`, hl)}
                    </span>
                  )}
                  <span className="truncate">
                    {highlightMatches(d.displayTitle, hl, titleOffset)}
                  </span>
                  {alias !== undefined && (
                    // 只靠英文原名命中:行尾次要色显示英文名(VSCode commandAlias),让用户知道为何命中。
                    <span
                      data-command-alias=""
                      className={`ml-auto min-w-0 truncate ${pickerRowSecondaryClassName(idx === selectedIndex)}`}
                    >
                      {alias}
                    </span>
                  )}
                  {d.hotkeyParts.length > 0 && (
                    <span
                      className={`${alias === undefined ? 'ml-auto ' : ''}flex shrink-0 items-center gap-0.5`}
                    >
                      {d.hotkeyParts.map((p) => (
                        <KeyCap key={p}>{p}</KeyCap>
                      ))}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
