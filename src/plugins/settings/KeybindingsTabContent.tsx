// 快捷键参考表(Settings → 快捷键 tab)。
// 订阅 commands registry,列出全部命令(对齐 VSCode 键盘快捷方式编辑器:无快捷键的显示「未绑定」,可直接录键),按 category 分组。
// KeyCap 渲染 hotkey,跟 CommandPalette 风格一致。
// 行右键 / Shift+F10 菜单(VSCode keybindingsEditor onContextMenu),外壳同 tab 右键菜单。BDD: src/__tests__/list-context-menus/

import { HOTKEY_NAMED_KEY_LABELS } from '../../../electron/shared/hotkey-key-labels';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSettingsStore } from '@/plugins/settings/store';
import { Badge, IconButton, Input, KeyCap } from '@/design';
import { announce } from '@/lib/announce';
import { clampSearchQuery, MAX_SEARCH_QUERY_LEN, normalizeSearchQuery } from '@/lib/search-query';
import { coApp } from '@/plugins/co-app';
import { useRegistry } from '../registries/useRegistry';
import { defaultHotkeysOf, type CommandSpec } from '@/plugins/registries/CommandRegistry';
import {
  canonicalHotkey,
  formatHotkey,
  hotkeyFilterQuery,
  formatHotkeyParts,
  detectPlatform,
  hotkeySignature,
  hotkeyUserSettingsLabel,
  isHotkeyKeyName,
  type HotkeySignature,
  type Platform,
} from '@/plugins/command-palette/format-hotkey';
import {
  getEffectiveHotkey,
  resolveEffectiveHotkeys,
  useKeybindingsStore,
} from '@/plugins/keybindings/keybindings-store';
import { KeybindingCaptureModal, eventToCombo, hotkeyEditOf } from '@/plugins/keybindings/KeybindingCaptureModal';
import { ownValue } from '@shared/own-value';
import { useT, useTWithFallback, useLocale, englishWithFallback, translateCount } from '@/i18n';
import { lowerIfNeeded } from '../../../electron/shared/lower-if-needed';
import { groupKeepingOrder } from '@/lib/group-keeping-order';
import { ResetIcon } from '@/lib/ui-icons';
import { TabContextMenu, type TabMenuEntry } from '@/lib/TabContextMenu';
import { copyToClipboardOrNotify } from '@/panels/Explorer/copy-to-clipboard';
import { isSortedBy } from '@/lib/is-sorted-by';
import { renderTemplate } from '@/lib/render-template';
import { useCloseWhenGone } from '@/lib/use-close-when-gone';
import { byDisplayTitle } from '@/plugins/command-palette/by-display-title';
import { reservedHotkeyOfCommand, reservedPickerHotkeyOf } from '@/plugins/picker/use-picker-toggle-hotkey';
import { selectShadowedBindings } from '@/plugins/command-palette/useCommandHotkeys';

const PLATFORM = detectPlatform();
const COMMAND_PALETTE_HOTKEY_PARTS = formatHotkeyParts('mod+shift+p', PLATFORM);
const EMPTY_KEYBINDING_DISPLAY_COMMANDS: DisplayCommand[] = [];
const KEYBINDING_ROW_CLASS_NAME = 'flex items-center gap-3 px-4 py-3 text-xs';
const KEYBINDING_ROW_BORDER_CLASS_NAME = `${KEYBINDING_ROW_CLASS_NAME} border-t border-line/50`;
// 命令标题占据剩余宽度并可省略号截断(title 给全称);flex 基准 6rem、可收缩到 0(min-w-0):空间不足时与键帽组按基准
// 比例一起收缩(4 键组合时键帽组换行),而不是固定最小宽度把编辑 / 重置按钮挤出列表。id 徽标(min-w-0,最多占 40%)
// 基准是自身内容宽,先收缩;列表窄于 28rem 时徽标隐藏。编辑 / 重置按钮 shrink-0 始终完整可见。未覆盖时的重置按钮宽时
// invisible 占位(各行键帽列对齐),窄时 hidden 让出宽度给标题。
export const KEYBINDING_TITLE_CLASS_NAME = 'min-w-0 flex-[1_1_6rem] truncate text-sm text-fg';
// id 徽标保留原大小写(命令 id 区分大小写,大写化会误导照抄),靠 Badge 浅底 + <code> 等宽与标题区分。
export const KEYBINDING_ID_BADGE_CLASS_NAME = 'min-w-0 max-w-[40%] @max-md:hidden';
/** 过滤结果在输入停下多久后播报(VSCode keybindingsEditor delayedFiltering 300ms)。 */
export const KEYBINDINGS_SEARCH_ANNOUNCE_DELAY_MS = 300;
const EDIT_HOTKEY_ICON = (
  <svg
    viewBox="0 0 16 16"
    width="11"
    height="11"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
  >
    <path d="M11.5 1.5l3 3-9 9-3.5.5.5-3.5z" />
  </svg>
);
const RESET_HOTKEY_ICON = <ResetIcon size={11} />;
// 「录制按键」切换按钮的键盘图标(VSCode keybindingsRecordKeysIcon = codicon record-keys)。
const RECORD_KEYS_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.2">
    <rect x="1.5" y="3.5" width="13" height="9" rx="1.5" />
    <path d="M4 6.5h1M7.5 6.5h1M11 6.5h1M4.5 9.5h7" strokeLinecap="round" />
  </svg>
);
/**
 * 搜索框聚焦时开始录制按键搜索(VSCode keybindings.editor.recordSearchKeys:mac ⌥⌘K、其它 Alt+K)。录制中按下的组合写成
 * 引号精确查询(VSCode quoteRecordedKeys),Esc 退出录制。
 */
export const RECORD_SEARCH_KEYS_HOTKEY = PLATFORM === 'mac' ? 'mod+alt+k' : 'alt+k';
const RECORD_SEARCH_KEYS_CANONICAL = canonicalHotkey(RECORD_SEARCH_KEYS_HOTKEY, PLATFORM);

/**
 * 录制模式下一次按键 → 新的搜索串(VSCode KeybindingsSearchWidget printKeybinding + quoteRecordedKeys:`"cmd+shift+p"`);
 * 单独的修饰键 / 无法表示的组合 → null(搜索串不变)。
 */
export function recordedKeysQuery(e: KeyboardEvent, platform: Platform = PLATFORM): string | null {
  const combo = eventToCombo(e, platform);
  return combo === null ? null : exactHotkeyQuery(combo, platform);
}

/** 按该快捷键精确过滤的搜索串(引号 = 修饰键集合相同;VSCode showSimilarKeybindings / quoteRecordedKeys)。 */
function exactHotkeyQuery(hotkey: string, platform: Platform): string {
  return `"${hotkeyFilterQuery(hotkey, platform)}"`;
}

/**
 * VSCode filterByText:开头、结尾的引号各自去掉(引号查询写到一半 `"cmd+s` 按普通查询 `cmd+s`),两端都有才是精确匹配
 *(completeMatch)。
 */
function splitQuotes(qLower: string): { readonly text: string; readonly exact: boolean } {
  const first = qLower.startsWith('"');
  const last = qLower.endsWith('"');
  const text = qLower.slice(first ? 1 : 0, last && qLower.length > 1 ? -1 : undefined).trim();
  return { text, exact: first && last && qLower.length > 1 };
}

export interface DisplayCommand {
  readonly cmd: CommandSpec;
  readonly displayTitle: string;
  readonly displayCategory: string;
  /** 预计算的 effective hotkey(含 user override;无 / 解绑则 undefined)(打磨 R29). */
  readonly effectiveHotkey: string | undefined;
  /** 预计算的 hotkey 段(无则空数组). */
  readonly hotkeyParts: readonly string[];
  /** 附加默认键(未被用户覆盖时;如下一个编辑器的 ⇧⌘])各自的 hotkey 段,排在主键之后显示。 */
  readonly secondaryHotkeyParts?: readonly (readonly string[])[];
  /** 附加默认键的运行时语义(按快捷键搜索时与主键一样比对)。 */
  readonly secondaryHotkeySigs?: readonly (HotkeySignature | null)[];
  /** 该命令是否被用户 override(决定 reset 按钮可见). */
  readonly isOverridden: boolean;
  /** effective hotkey 落在 Quick Open / 命令面板保留键上(分发忽略,行内标注「未生效」)。 */
  readonly reserved?: boolean;
  /** 保留键归属命令(转到文件… ⌘P / 显示所有命令 ⇧⌘P):显示保留键,标「保留键，不可更改」,不可编辑。 */
  readonly fixed?: boolean;
  /** 搜索用小写 haystack,随命令/语言/override 变化预计算. */
  readonly searchHaystack: string;
  /** 只含命令名 / 分类 / id(及英文原名)的小写文本:多词查询逐词比对用(不含快捷键文本,`cmd s` 不因键位文本里有这两个词而命中)。 */
  readonly nameHaystack?: string;
  /** effective hotkey 的运行时语义(修饰键位 + 主键),按快捷键搜索(cmd+s)时比对;无快捷键则缺省. */
  readonly hotkeySig?: HotkeySignature | null;
}

export interface Bucket {
  readonly category: string;
  readonly items: readonly DisplayCommand[];
}

const EMPTY_KEYBINDING_BUCKETS: Bucket[] = [];
const EMPTY_VISIBLE_KEYBINDING_COMMANDS: DisplayCommand[] = [];
const EMPTY_HOTKEY_PARTS: readonly string[] = [];

export function keybindingRowClassName(index: number): string {
  return index > 0 ? KEYBINDING_ROW_BORDER_CLASS_NAME : KEYBINDING_ROW_CLASS_NAME;
}


function byCategory(a: Bucket, b: Bucket): number {
  return a.category.localeCompare(b.category);
}

/** 按 displayCategory 分组,每组按 displayTitle 字母序;空 category 归 defaultGroup. */
export function groupByCategory(
  commands: readonly DisplayCommand[],
  defaultGroup: string,
): Bucket[] {
  if (commands.length === 0) return EMPTY_KEYBINDING_BUCKETS;
  const groups = groupKeepingOrder(commands, (d) => d.displayCategory || defaultGroup);
  const buckets = new Array<Bucket>(groups.length);
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i]!;
    let items = group.items;
    if (items.length > 1 && !isSortedBy(items, byDisplayTitle)) {
      // owned=false 时 items 就是入参数组,不能原地排 → 拷一份再排。
      const sortable = group.owned ? (items as DisplayCommand[]) : copyCommands(items);
      sortable.sort(byDisplayTitle);
      items = sortable;
    }
    buckets[i] = { category: group.key, items };
  }
  if (buckets.length > 1 && !isSortedBy(buckets, byCategory)) {
    buckets.sort(byCategory);
  }
  return buckets;
}

function copyCommands(commands: readonly DisplayCommand[]): DisplayCommand[] {
  const copy = new Array<DisplayCommand>(commands.length);
  for (let i = 0; i < commands.length; i++) copy[i] = commands[i]!;
  return copy;
}

/** 搜索框里可写的修饰键名 → 快捷键串词汇(mac 键帽符号、非 mac 键帽名 Windows / Super 与常见别名都认)。 */
const QUERY_MODIFIERS: Readonly<Record<string, string>> = {
  cmd: 'cmd', meta: 'cmd', command: 'cmd', win: 'cmd', windows: 'cmd', super: 'cmd', '⌘': 'cmd',
  mod: 'mod',
  ctrl: 'ctrl', control: 'ctrl', '⌃': 'ctrl',
  shift: 'shift', '⇧': 'shift',
  alt: 'alt', opt: 'alt', option: 'alt', '⌥': 'alt',
};

/** mac 键帽的修饰键符号:可紧贴书写(⌘⇧P / ⌃Tab,与列表键帽一样不写 +),解析时逐个拆成修饰键段。 */
const MODIFIER_SYMBOL_RE = /[⌘⌃⇧⌥]/g;
const MODIFIER_SYMBOL_TEST_RE = /[⌘⌃⇧⌥]/;
// 段分隔:`+` 或空白(VSCode splitKeybindingWords 先按空格切词、再按 `+` 拆)。
const HOTKEY_QUERY_SPLIT_RE = /\s*\+\s*|\s+/;
const WHITESPACE_RE = /\s/;
/** 只有修饰键的查询借一个主键算修饰键位(hotkeySignature 要完整组合),结果的主键记作空串 = 不比主键。 */
const MODIFIERS_ONLY_PROBE_KEY = 'a';
const WHITESPACE_SPLIT_RE = /\s+/;

/** 列表键帽显示的主键符号 → 快捷键主键名(⌃⇥ 与 ctrl+tab 搜同一个键;VSCode 按键名 Tab 搜,这里键帽画的是 ⇥)。 */
const QUERY_KEY_SYMBOLS: Readonly<Record<string, string>> = {
  '⇥': 'tab', '↵': 'enter', '⎋': 'escape', '␣': 'space', '⌫': 'backspace', '⌦': 'delete',
  '↑': 'arrowup', '↓': 'arrowdown', '←': 'arrowleft', '→': 'arrowright', '⇞': 'pageup', '⇟': 'pagedown',
};

/**
 * 列表显示名与键名不同的命名键(`PauseBreak` = pause):照显示名 / 「复制」的写法也能按键搜(VSCode 按键的 ariaLabel 比对)。
 */
const QUERY_KEY_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(HOTKEY_NAMED_KEY_LABELS)
    .filter(([key, label]) => label.toLowerCase() !== key)
    .map(([key, label]) => [label.toLowerCase(), key]),
);

/**
 * 按快捷键搜索的查询:修饰键 + 主键(sig.key 为空串 = 只写了修饰键,不比主键);exact = 引号包住(修饰键集合须相同);alsoText = 只用空格分隔的词(`cmd s`)——
 * 同时按文本匹配(VSCode KeybindingItemMatches 按键与命令名匹配是「或」:`alt click` 照样命中名字里有这两个词的命令)。
 */
interface HotkeyQuery {
  readonly sig: HotkeySignature;
  readonly exact: boolean;
  readonly alsoText: boolean;
  /** 可按连续子串比主键的原词(用户键入的写法,多于 1 个字符);引号查询、键帽符号(`␣`)、单字符 → 缺省 = 主键须相等。 */
  readonly partialKey?: string;
}

/**
 * 查询是否「修饰键 … 主键」形态(对齐 VSCode 键盘快捷方式编辑器 splitKeybindingWords 按空格 / `+` 拆词、修饰键词与键位逐个比对):
 * `+` 或空格分隔的修饰键名(cmd+shift+p / cmd shift p)或紧贴的 mac 修饰键符号(⌘⇧P / ⇧⌘P / ⌃Tab)都认,修饰键按无序集合比较;
 * 末段是非空的非修饰键,主键可写键帽符号(⇥ / ↵ …)。是 → 返回运行时语义;否则 null(按文本搜索)。`"cmd+s"`(引号)= 精确搜索:
 * 同 VSCode filterByText 先去首尾引号、只按键位匹配,无修饰的单键(`"f5"`)也按键位解析;无修饰单段不是已知键名
 *(`"save"`)时同时按去引号文本匹配。
 */
function parseHotkeyQuery(text: string, exact: boolean, platform: Platform): HotkeyQuery | null {
  const alsoText = !exact && !text.includes('+') && !MODIFIER_SYMBOL_TEST_RE.test(text);
  if (alsoText && !WHITESPACE_RE.test(text)) return null;
  const segments = text
    .replace(MODIFIER_SYMBOL_RE, '$&+')
    .trim()
    .split(HOTKEY_QUERY_SPLIT_RE)
    .filter((seg) => seg !== '');
  if (segments.length < (exact ? 1 : 2)) return null;
  const typedKey = segments[segments.length - 1]!;
  // 末段也是修饰键(`shift+cmd`,主键还没写)→ 只比修饰键:VSCode matchPart 每个词各自比对,只有修饰键词也算命中、与顺序无关
  //(按 shift+cmd+s 的顺序键入时列表不中途清空)。引号精确查询必须有主键(isCompleteMatch)→ 仍按文本。
  const modifiersOnly = Object.hasOwn(QUERY_MODIFIERS, typedKey);
  if (modifiersOnly && exact) return null;
  const key = modifiersOnly
    ? MODIFIERS_ONLY_PROBE_KEY
    : (ownValue(QUERY_KEY_SYMBOLS, typedKey) ?? ownValue(QUERY_KEY_LABELS, typedKey.toLowerCase()) ?? typedKey);
  let combo = '';
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    if (!Object.hasOwn(QUERY_MODIFIERS, seg)) return null;
    combo += `${QUERY_MODIFIERS[seg]}+`;
  }
  if (modifiersOnly) combo += `${QUERY_MODIFIERS[typedKey]}+`;
  const sig = hotkeySignature(combo + key, platform);
  if (sig !== null && modifiersOnly) return { sig: { mask: sig.mask, key: '' }, exact, alsoText };
  // 无修饰单段不是已知键名(`"save"`)→ 同时按去引号文本匹配(录到的少见键 `"mediaplaypause"` 仍按键位命中)。
  if (sig === null) return null;
  const wordAlsoText = segments.length === 1 && !isHotkeyKeyName(sig.key);
  const partial =
    !exact &&
    typedKey.length > 1 &&
    !Object.hasOwn(QUERY_KEY_SYMBOLS, typedKey) &&
    !Object.hasOwn(QUERY_KEY_LABELS, typedKey.toLowerCase());
  return { sig, exact, alsoText: alsoText || wordAlsoText, ...(partial ? { partialKey: typedKey } : {}) };
}

/**
 * VSCode 同款(KeybindingItemMatches):主键相等(多字符主键没写完按连续子串,见 keyMatchesQuery);修饰键 —— 普通查询要求查询的修饰键都在绑定里(cmd+s 命中 ⌘S 与 ⇧⌘S,
 * 不命中 ⇧⌘E),引号精确查询要求修饰键集合相同。
 */
function matchesHotkeyQuery(d: DisplayCommand, hq: HotkeyQuery): boolean {
  if (sigMatchesQuery(d.hotkeySig, hq)) return true;
  for (const sig of d.secondaryHotkeySigs ?? []) if (sigMatchesQuery(sig, hq)) return true;
  return false;
}

/**
 * VSCode matchesKeyCode:引号精确查询、或查询词 / 键名只有一个字符 → 须相等;否则查询词是键名的连续子串即可
 *(`cmd+ent` 命中 ⌘Enter —— 多字符主键写到一半列表不清空)。键帽符号写的主键(`⌘␣`)是单个字符 → 须相等。
 */
function keyMatchesQuery(key: string, hq: HotkeyQuery): boolean {
  const wanted = hq.sig.key;
  if (wanted === '' || key === wanted) return true;
  // 归一后的键名与原词都比:`down` 归一成 arrowdown,原词 down 还应命中 pagedown(VSCode 拿原词比键名)
  const partial = hq.partialKey;
  if (partial === undefined || key.length <= 1) return false;
  if (key.includes(wanted) || key.includes(partial)) return true;
  // 显示名与键名不同的命名键(`PauseBreak`):照显示名写到一半(`⇧⌘PauseB` / `Break`)也命中(VSCode 拿查询词比 ariaLabel)
  const label = ownValue(HOTKEY_NAMED_KEY_LABELS, key)?.toLowerCase();
  return label !== undefined && label.includes(partial.toLowerCase());
}

function sigMatchesQuery(sig: HotkeySignature | null | undefined, hq: HotkeyQuery): boolean {
  if (!sig || !keyMatchesQuery(sig.key, hq)) return false;
  return hq.exact ? sig.mask === hq.sig.mask : (sig.mask & hq.sig.mask) === hq.sig.mask;
}

/**
 * 整串是子串,或按空白拆出的每个词都在命令名 / 分类 / id 里(VSCode KeybindingItemMatches.matches 整串不中再逐词比对命令名,
 * 与词序无关;键位另按 matchesHotkeyQuery 比)。
 */
function matchesText(d: DisplayCommand, textQuery: string, words: readonly string[]): boolean {
  if (d.searchHaystack.includes(textQuery)) return true;
  if (words.length < 2 || d.nameHaystack === undefined) return false;
  for (const word of words) if (!d.nameHaystack.includes(word)) return false;
  return true;
}

/** @param textQuery 文本匹配用的查询(引号查询已去引号);words 是它按空白拆出的词。 */
function matches(d: DisplayCommand, textQuery: string, words: readonly string[], hq: HotkeyQuery | null): boolean {
  if (hq === null) return matchesText(d, textQuery, words);
  return matchesHotkeyQuery(d, hq) || (hq.alsoText && matchesText(d, textQuery, words));
}

export function selectVisibleKeybindingCommands(
  commands: readonly DisplayCommand[],
  query: string,
  platform: Platform = PLATFORM,
): DisplayCommand[] {
  const q = normalizeSearchQuery(query);
  // 引号查询解析不成键位(`"save as"`)→ 按去引号后的文本匹配(带引号原串在命令文本里永远找不到)。
  const { text: textQuery, exact } = splitQuotes(q.length > 0 ? lowerIfNeeded(q) : '');
  // 只有引号(`"` / `""` / `" "`):VSCode 非空查询进 filterByText,去引号后什么也匹配不上 → 无结果(不是「没有查询」)
  if (q.length > 0 && textQuery.length === 0) return EMPTY_VISIBLE_KEYBINDING_COMMANDS;
  const hasQuery = textQuery.length > 0;
  const hq = hasQuery ? parseHotkeyQuery(textQuery, exact, platform) : null;
  const words = textQuery.split(WHITESPACE_SPLIT_RE);
  let selected: DisplayCommand[] | null = null;
  let count = 0;

  for (let i = 0; i < commands.length; i++) {
    const d = commands[i]!;
    const visible = !hasQuery || matches(d, textQuery, words, hq);
    if (!visible) {
      if (selected === null) {
        selected = new Array<DisplayCommand>(commands.length);
        for (let j = 0; j < i; j++) selected[j] = commands[j]!;
        count = i;
      }
      continue;
    }
    if (selected !== null) selected[count++] = d;
  }

  if (selected === null) return commands as DisplayCommand[];
  selected.length = count;
  return count === 0 ? EMPTY_VISIBLE_KEYBINDING_COMMANDS : selected;
}

/** @param englishText 非英文界面下的英文原名(标题 + 分类,与命令面板同源;VSCode 同样可按英文命令名搜)。 */
export function buildCommandSearchHaystack(
  displayTitle: string,
  displayCategory: string,
  commandId: string,
  effectiveHotkey: string | undefined,
  englishText?: string,
): string {
  const base = `${displayTitle} ${displayCategory} ${commandId} ${effectiveHotkey ?? ''}`;
  return lowerIfNeeded(englishText ? `${base} ${englishText}` : base);
}

/**
 * 快捷键的搜索文本:原始串(mod+t)+ 平台显示形式(mac `⌘T`、其它 `Ctrl+T`)+ 按固定修饰键顺序的英文名
 *(mac cmd+shift+t;其它 ctrl+shift+t —— 原始串与显示形式保留注册时的段序,`shift+mod+enter` 不按常规顺序
 * 输入就搜不到;mac 键帽只有符号,用户常输 cmd)。否则占位写「可搜索快捷键」,Windows 输 ctrl+t、mac 输 ⌘ / cmd
 * 都搜不到。两平台对称。
 */
export function hotkeySearchText(hotkey: string, platform: Platform): string {
  return `${hotkey} ${formatHotkey(hotkey, platform)} ${hotkeyFilterQuery(hotkey, platform)}`;
}

/** 已绑定(有生效快捷键)的命令数;解绑的不算。 */
export function countBoundCommands(commands: readonly DisplayCommand[]): number {
  let count = 0;
  for (const d of commands) {
    if (d.effectiveHotkey !== undefined) count += 1;
  }
  return count;
}

type TranslateWithFallback = (key: string | undefined, fallback: string) => string;

export function buildKeybindingDisplayCommands(
  allCommands: readonly CommandSpec[],
  tk: TranslateWithFallback,
  overrides: Readonly<Record<string, string>>,
  platform: Platform,
  english?: TranslateWithFallback,
): DisplayCommand[] {
  if (allCommands.length === 0) return EMPTY_KEYBINDING_DISPLAY_COMMANDS;
  const out = new Array<DisplayCommand>(allCommands.length);
  for (let i = 0; i < allCommands.length; i++) {
    const cmd = allCommands[i]!;
    const fixedHotkey = reservedHotkeyOfCommand(cmd.id);
    // 只认自有属性(toString 等命令 id)。保留键命令按「无 override」处理(旧版本存下的 override 不分发也不显示,
    // 行上无重置入口 —— 同 VSCode 不可改的行);存储原样保留不清理。
    const isOverridden = fixedHotkey === undefined && Object.hasOwn(overrides, cmd.id);
    // 全部生效键(主键在前);保留键命令 = 保留键 + 附加默认键(显示所有命令的 F1)。
    const all = fixedHotkey !== undefined ? [fixedHotkey, ...(cmd.secondaryHotkeys ?? [])] : resolveEffectiveHotkeys(cmd, overrides);
    const effective = all[0];
    const secondary = all.length > 1 ? all.slice(1) : undefined;
    const displayTitle = tk(cmd.titleKey, cmd.title);
    const displayCategory = tk(cmd.categoryKey, cmd.category ?? '');
    let englishText: string | undefined;
    if (english) {
      const enTitle = english(cmd.titleKey, cmd.title);
      const enCategory = english(cmd.categoryKey, cmd.category ?? '');
      if (enTitle !== displayTitle || enCategory !== displayCategory) englishText = `${enTitle} ${enCategory}`;
    }
    out[i] = {
      cmd,
      displayTitle,
      displayCategory,
      effectiveHotkey: effective,
      hotkeyParts: effective ? formatHotkeyParts(effective, platform) : EMPTY_HOTKEY_PARTS,
      ...(secondary
        ? {
            secondaryHotkeyParts: secondary.map((h) => formatHotkeyParts(h, platform)),
            secondaryHotkeySigs: secondary.map((h) => hotkeySignature(h, platform)),
          }
        : {}),
      isOverridden,
      reserved: fixedHotkey === undefined && reservedPickerHotkeyOf(effective, platform) !== null,
      fixed: fixedHotkey !== undefined,
      // haystack 用 effective hotkey(含 override)而非原 cmd.hotkey(打磨 R29):
      // 否则 override 后搜索仍只能命中默认组合,与列表显示的 effective 不一致。
      // 打磨 R52:随 displayCommands 预计算,避免每次输入都逐行 join + lower-case。
      searchHaystack: buildCommandSearchHaystack(
        displayTitle,
        displayCategory,
        cmd.id,
        effective ? all.map((h) => hotkeySearchText(h, platform)).join(' ') : undefined,
        englishText,
      ),
      nameHaystack: buildCommandSearchHaystack(displayTitle, displayCategory, cmd.id, undefined, englishText),
      hotkeySig: effective ? hotkeySignature(effective, platform) : null,
    };
  }
  return out;
}

/**
 * 右键「复制」的文本(VSCode copyKeybinding:`{ "key": …, "command": … }`,两空格缩进)。key 用 VSCode keybindings.json 的写法
 *(getUserSettingsLabel,见 hotkeyUserSettingsLabel);未绑定 → 空串。windowsHost 区分非 mac 的 Windows / Linux。
 */
export function keybindingCopyText(
  commandId: string,
  hotkey: string | undefined,
  platform: Platform,
  windowsHost?: boolean,
): string {
  const key = hotkey === undefined ? '' : hotkeyUserSettingsLabel(hotkey, platform, windowsHost);
  return JSON.stringify({ key, command: commandId }, null, '  ');
}

export function hasCommandId(commands: readonly CommandSpec[], id: string): boolean {
  for (const command of commands) {
    if (command.id === id) return true;
  }
  return false;
}

export function KeybindingsTabContent() {
  const allCommands = useRegistry(coApp.commands);
  const [query, setQuery] = useState('');
  // 录制按键搜索(VSCode 键盘快捷方式编辑器「录制按键」开关):开着时搜索框里的按键不输入文字,而是把按下的组合写成精确查询。
  const [recording, setRecording] = useState(false);
  const [editing, setEditing] = useState<CommandSpec | null>(null);
  const setHotkey = useKeybindingsStore((s) => s.setHotkey);
  const reset = useKeybindingsStore((s) => s.reset);
  // 订阅 overrides:下方过滤/列表直接读它,且这一个 selector 订阅就能让
  // setHotkey/reset 后 effective hotkey 变化触发组件重渲(打磨 R3:删除原先
  // 多余的第二个裸订阅,单订阅已足够)。
  const overrides = useKeybindingsStore((s) => s.overrides);
  const t = useT();
  const tk = useTWithFallback();
  // locale 失效键(打磨 R31):tk identity 稳定,切语言不会让下面 memo 重算 →
  // displayTitle/displayCategory 会停留旧语言。用 locale 值驱动重算。
  const locale = useLocale();

  const displayCommands = useMemo<readonly DisplayCommand[]>(() => {
    // locale 也作 deps:tk 内部按 locale 翻译;非英文界面另把英文原名拼进搜索文本(与命令面板一致)。
    return buildKeybindingDisplayCommands(
      allCommands, tk, overrides, PLATFORM, locale === 'en' ? undefined : englishWithFallback,
    );
  }, [allCommands, tk, overrides, locale]);

  const buckets = useMemo(() => {
    const filtered = selectVisibleKeybindingCommands(displayCommands, query);
    return groupByCategory(filtered, t('keybindings.default_group'));
  }, [displayCommands, query, t]);

  const emptyText = displayCommands.length === 0 ? t('keybindings.no_commands') : t('keybindings.no_match');
  // a11y:焦点在搜索框时须播报过滤结果。空态行与列表互换、与内容同一次提交出现,自身作 live region 多数读屏不播
  //(MDN Live regions)→ 经常驻播报区 announce(VSCode keybindingsEditor renderKeybindingsEntries:每次过滤
  // accessibilityService.alert「显示 N 个键绑定」+ 常驻 aria-live=assertive 元素;输入经 delayedFiltering 300ms)。
  // 打开时与查询变化后停下 300ms 播一次;无结果时播可见空态文案。刻意差异:只改快捷键而结果文案不变时不播(VSCode 重绘即播)。
  const visibleCount = buckets.reduce((n, b) => n + b.items.length, 0);
  const resultAnnouncement = visibleCount === 0 ? emptyText : translateCount('keybindings.showing', visibleCount);

  const boundCount = useMemo(() => countBoundCommands(displayCommands), [displayCommands]);
  // 冲突落败行(与全局热键分发同一张表判定:用户绑定优先于默认,同层先注册者优先)→ 实际响应该键的命令。
  const shadowed = useMemo(
    () => selectShadowedBindings(allCommands, PLATFORM, overrides),
    [allCommands, overrides],
  );
  const searchPlaceholderLabel = t(recording ? 'keybindings.search_placeholder_recording' : 'keybindings.search_placeholder');
  const recordKeysLabel = t('keybindings.record_keys');
  const unboundLabel = t('keybindings.unbound');
  const editHotkeyLabel = t('keybindings.edit_hotkey');
  const reservedFixedLabel = t('keybindings.reserved_fixed');

  // race(R50):快捷键编辑弹窗持有打开时捕获的 editing command。若弹窗打开期间插件 reload/disable
  // 把该命令移出 registry,onSave/onReset 仍会用旧 command id 写 override → 写到已不存在的命令,
  // 同 id 命令日后重注册时意外继承旧绑定(stale write)。命令从 allCommands 消失即自动关闭弹窗。
  useCloseWhenGone(editing, allCommands, (live, cmd) => hasCommandId(live, cmd.id), () =>
    setEditing(null),
  );
  // 弹窗开着时同 id 命令原地重注册(插件 reload,默认键可能变了)→ 显示与保存按此刻 registry 里的那一个(打开时捕获的是旧对象:
  // 按旧默认键判「与生效键相同」不写覆盖,显示的当前 / 默认键也是旧的)
  const editingLive = editing === null ? null : (allCommands.find((c) => c.id === editing.id) ?? editing);

  // 恢复默认 / 删除 / 更改快捷键后焦点会掉到 body(重置按钮变 disabled + invisible;按快捷键过滤时行随键变化被滤掉;
  // 录键弹窗关闭还原的元素已卸载)→ 提交后移到同行的编辑按钮;该行被搜索过滤掉或编辑按钮已禁用(focus() 无效,
  // 焦点仍落 body)时回到搜索框(VSCode keybindingsEditor 改完 this.focus():有当前条目选中它,否则聚焦搜索框)。
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      announce(resultAnnouncement, { politeness: 'assertive', doc: rootRef.current?.ownerDocument });
    }, KEYBINDINGS_SEARCH_ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, resultAnnouncement]);
  const focusEditAfterChangeRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = focusEditAfterChangeRef.current;
    if (id === null) return;
    focusEditAfterChangeRef.current = null;
    for (const el of rootRef.current?.querySelectorAll<HTMLButtonElement>('[data-keybinding-edit]') ?? []) {
      if (el.dataset['keybindingEdit'] === id && !el.disabled) {
        el.focus();
        return;
      }
    }
    searchRef.current?.focus();
  });
  // 命令「首选项:打开键盘快捷方式」切到本页后焦点落到搜索框(本页挂载时 / 已显示时收到请求;取走即清除,之后切回不抢焦点)。
  const searchFocusRequested = useSettingsStore((s) => s.tabSearchFocusRequested);
  useEffect(() => {
    if (searchFocusRequested && useSettingsStore.getState().takeTabSearchFocus()) searchRef.current?.focus();
  }, [searchFocusRequested]);

  const resetHotkey = (id: string) => {
    focusEditAfterChangeRef.current = id;
    reset(id);
  };
  // 录键保存 / 删除快捷键(combo 空串):与当前生效键相同不写,等于默认键即恢复默认(hotkeyEditOf)。
  const applyHotkey = (cmd: CommandSpec, combo: string) => {
    focusEditAfterChangeRef.current = cmd.id;
    const edit = hotkeyEditOf(cmd, combo, useKeybindingsStore.getState().overrides, PLATFORM, allCommands);
    if (edit === 'reset') reset(cmd.id);
    else if (edit === 'set') setHotkey(cmd.id, combo);
  };

  // 行右键菜单(VSCode keybindingsEditor 同组同序):复制 / 复制命令 ID / 复制命令标题 ─ 更改快捷键…(未绑定时为「添加快捷键…」)
  // ─ 删除快捷键 / 重置快捷键 ─ 显示相同的快捷键。不适用的项置灰(VSCode 同):未绑定 → 删除 / 显示相同置灰;未覆盖 → 重置置灰;
  // 保留键命令不可改 → 更改 / 删除置灰。跳过:已绑定时的「添加快捷键…」(一个命令只存一条覆盖,无「再加一条」)、
  // 更改 When 表达式(无 when 条件)。
  const menuEntriesFor = (d: DisplayCommand) => (): TabMenuEntry[] => {
    const cmd = d.cmd;
    const bound = d.effectiveHotkey !== undefined;
    const copyFailed = t('panels.terminal.ctx.copy_failed');
    const copy = (text: string) => () => void copyToClipboardOrNotify(text, copyFailed);
    return [
      { label: t('keybindings.ctx.copy'), onSelect: copy(keybindingCopyText(cmd.id, d.effectiveHotkey, PLATFORM)) },
      { label: t('keybindings.ctx.copy_command_id'), onSelect: copy(cmd.id) },
      { label: t('keybindings.ctx.copy_command_title'), onSelect: copy(d.displayTitle) },
      'separator',
      {
        label: bound ? t('keybindings.ctx.change') : t('keybindings.ctx.add'),
        onSelect: () => setEditing(cmd),
        disabled: d.fixed,
      },
      'separator',
      { label: t('keybindings.ctx.remove'), onSelect: () => applyHotkey(cmd, ''), disabled: !bound || d.fixed },
      { label: t('keybindings.ctx.reset'), onSelect: () => resetHotkey(cmd.id), disabled: !d.isOverridden },
      'separator',
      {
        label: t('keybindings.ctx.show_same'),
        // VSCode showSimilarKeybindings:引号精确搜索(修饰键集合相同),⌘S 不连带列出 ⌥⌘S。
        onSelect: () => setQuery(exactHotkeyQuery(d.effectiveHotkey!, PLATFORM)),
        disabled: !bound,
      },
    ];
  };

  return (
    <div ref={rootRef} className="space-y-6">
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Input
            ref={searchRef}
            size="sm"
            // a11y(A5 同族):placeholder 无参数 → 复用作 aria-label。
            aria-label={searchPlaceholderLabel}
            placeholder={searchPlaceholderLabel}
            // 录制中打 RECORDING_KEYS_ATTR(@/lib/context-menu-key):mac 的 ⇧F10 编辑菜单入口(文档捕获阶段,先于下面
            // onKeyDown)见此标记让行,⇧F10 照常录成查询。
            data-recording-keys={recording ? '' : undefined}
            // 设置面板重新获焦(F6 / ⇧F6、点 dock tab、⇧⌘E 回编辑区)落到这里,不落到面板顶部的「搜索设置」框(panel-focus)
            data-panel-focus-preferred=""
            value={query}
            maxLength={MAX_SEARCH_QUERY_LEN}
            // 录制中不接受键入 / 粘贴的文字(VSCode 录制时 input 事件把值改回录到的组合)。
            onChange={(e) => {
              if (!recording) setQuery(clampSearchQuery(e.target.value));
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (recording) {
                // VSCode KeybindingsSearchWidget 录制:无修饰 Esc 退出录制(保留查询;equals(KeyCode.Escape),带修饰的 Esc 照常录);
                // 其余按键都不进输入框、不触发命令,按下的组合写成精确查询。刻意差异:无修饰的 Tab / ⇧Tab 放行做焦点移动
                //(VSCode 也录它们,键盘用户只能 Esc 出来)。
                if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) return;
                e.preventDefault();
                e.stopPropagation();
                if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
                  setRecording(false);
                  return;
                }
                const recorded = recordedKeysQuery(e.nativeEvent);
                if (recorded !== null) setQuery(recorded);
                return;
              }
              const combo = eventToCombo(e.nativeEvent);
              if (combo !== null && canonicalHotkey(combo, PLATFORM) === RECORD_SEARCH_KEYS_CANONICAL) {
                e.preventDefault();
                e.stopPropagation();
                setRecording(true);
                return;
              }
              // VSCode 键盘快捷方式编辑器同款:有内容时 Esc 清空并不再冒泡;空时不拦截,交给外层照常处理。
              if (e.key !== 'Escape' || query === '') return;
              e.preventDefault();
              e.stopPropagation();
              setQuery('');
            }}
            className="min-w-0 flex-1"
          />
          {recording && (
            // VSCode recording-badge「正在录制按键」。
            <Badge variant="accent-soft" className="shrink-0">
              {t('keybindings.recording')}
            </Badge>
          )}
          {/* VSCode 搜索框右侧的「录制按键」切换(ToggleActionViewItem):按下态 aria-pressed;切换后焦点回搜索框。 */}
          <IconButton
            aria-label={recordKeysLabel}
            title={`${recordKeysLabel} (${formatHotkey(RECORD_SEARCH_KEYS_HOTKEY, PLATFORM)})`}
            aria-pressed={recording}
            onClick={() => {
              setRecording((r) => !r);
              searchRef.current?.focus();
            }}
            className="shrink-0"
          >
            {RECORD_KEYS_ICON}
          </IconButton>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-fg-muted">
          <span>
            {t('keybindings.summary', { total: displayCommands.length, bound: boundCount })}
          </span>
          <span aria-hidden="true">·</span>
          {/* 整句模板(`{keys}` 占位):键帽与前后文字的间距由各语言文案决定 —— ko 助词「로」须紧贴键帽,不能由 flex 间距
              插进空格。键帽组整体不换行:窄宽时 ⇧⌘ 与 P 不被拆到两行。 */}
          <span data-testid="keybindings-palette-hint">
            {renderTemplate(t('keybindings.palette_hint'), {
              keys: (
                <span data-testid="keybindings-palette-keys" className="inline-flex items-center gap-0.5 whitespace-nowrap">
                  {COMMAND_PALETTE_HOTKEY_PARTS.map((p, i) => (
                    <KeyCap key={i}>{p}</KeyCap>
                  ))}
                </span>
              ),
            })}
          </span>
        </div>
      </div>

      <KeybindingCaptureModal
        visible={editing !== null}
        commandId={editing?.id ?? ''}
        commandTitle={editingLive ? tk(editingLive.titleKey, editingLive.title) : ''}
        currentHotkey={editingLive ? getEffectiveHotkey(editingLive) : undefined}
        defaultHotkey={editingLive ? defaultHotkeysOf(editingLive)[0] : undefined}
        allCommands={allCommands}
        overrides={overrides}
        onClose={() => setEditing(null)}
        // 冲突项点击:按该快捷键精确过滤列表(VSCode「显示相同的键绑定」,同右键菜单);被编辑的行多半不在结果里 → 焦点按同一兜底。
        onShowSameKeybindings={(combo) => {
          if (editing) focusEditAfterChangeRef.current = editing.id;
          setQuery(exactHotkeyQuery(combo, PLATFORM));
        }}
        onSave={(combo) => {
          // race(R50):保存瞬间从当前 registry 复检命令仍存在(覆盖 effect 关闭弹窗前的同帧
          // 点击);已移除则关弹窗不写,防 override 写到不存在的命令。
          if (!editing) return;
          if (!hasCommandId(allCommands, editing.id)) {
            setEditing(null);
            return;
          }
          applyHotkey(editingLive ?? editing, combo);
        }}
        onResetToDefault={() => {
          if (!editing) return;
          if (!hasCommandId(allCommands, editing.id)) {
            setEditing(null);
            return;
          }
          resetHotkey(editing.id);
        }}
      />

      {buckets.length === 0 ? (
        // 只静态显示;读屏播报见上方 resultAnnouncement(经常驻播报区)。
        <div className="rounded-md border border-dashed border-line bg-panel-soft/40 px-4 py-8 text-center text-xs text-fg-dim">
          {emptyText}
        </div>
      ) : (
        <div className="space-y-8">
          {buckets.map((bucket) => (
            <section key={bucket.category}>
              <h3 className="mb-3 border-b border-line pb-3 text-base font-medium text-fg">
                {bucket.category}
              </h3>
              {/* @container:行内按列表自身宽度决定是否显示命令 id 徽标(窄时隐藏,标题 / 键帽 / 编辑按钮优先)。
                  不 overflow-hidden:行内无底色不需裁圆角,裁了会切掉贴边按钮的焦点环。 */}
              <ul className="@container rounded-md border border-line bg-panel-soft/40">
                {bucket.items.map((d, idx) => {
                  const cmd = d.cmd;
                  const { hotkeyParts, isOverridden } = d; // 预计算(打磨 R29)
                  const shadowedBy = shadowed.get(cmd.id);
                  // 行可聚焦(tabIndex=-1,不进 Tab 序):右键按下即聚焦本行,菜单 Esc 关闭后焦点回到本行。
                  // 键盘回焦(Esc)时 focus-visible 画内嵌 focus-ring 轮廓(同搜索结果树 / 资源管理器行);鼠标点击不画。
                  return (
                    <TabContextMenu key={cmd.id} entries={menuEntriesFor(d)}>
                      <li tabIndex={-1} data-keybinding-row={cmd.id} className={`${keybindingRowClassName(idx)} outline-none focus-visible:outline-solid focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-focus-ring`}>
                        <span className={KEYBINDING_TITLE_CLASS_NAME} title={d.displayTitle}>
                          {d.displayTitle}
                        </span>
                        <Badge size="xs" className={KEYBINDING_ID_BADGE_CLASS_NAME}>
                          {/* 窄宽截断时悬停看完整命令 id */}
                          <code className="truncate" title={cmd.id}>
                            {cmd.id}
                          </code>
                        </Badge>
                        {d.reserved && (
                          <span className="shrink-0 text-2xs text-error">{t('keybindings.reserved_inactive')}</span>
                        )}
                        {d.fixed && <span className="shrink-0 text-2xs text-fg-dim">{reservedFixedLabel}</span>}
                        {shadowedBy && (
                          <span
                            data-testid="keybinding-conflict"
                            className="shrink-0 text-2xs text-warning"
                            title={t('keybindings.conflict_shadowed_by', {
                              command: tk(shadowedBy.titleKey, shadowedBy.title),
                            })}
                          >
                            {t('keybindings.conflict')}
                          </span>
                        )}
                        {hotkeyParts.length > 0 ? (
                          // 键帽组可收缩并换行(窄列表 + 4 键组合时折成两行),不把编辑 / 重置按钮挤出行外。
                          <span
                            data-testid="keybinding-keys"
                            className="flex min-w-0 flex-wrap items-center justify-end gap-0.5"
                          >
                            {hotkeyParts.map((p) => (
                              <KeyCap key={p}>{p}</KeyCap>
                            ))}
                            {/* 附加默认键:主键之后,以分隔符隔开(VSCode 键盘快捷方式编辑器每条键位一行;这里一命令一行)。 */}
                            {d.secondaryHotkeyParts?.map((parts, i) => (
                              <span key={i} className="contents">
                                <span aria-hidden="true" className="px-1 text-fg-dim">/</span>
                                {parts.map((p) => (
                                  <KeyCap key={p}>{p}</KeyCap>
                                ))}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="shrink-0 text-2xs text-fg-dim">{unboundLabel}</span>
                        )}
                        <IconButton
                          size="xs"
                          title={editHotkeyLabel}
                          // a11y(A76,A75 同族):多命令行的编辑按钮可见图标通用,aria-label 补命令名以区分。
                          aria-label={t('keybindings.edit_hotkey_for_aria', {
                            command: d.displayTitle,
                          })}
                          onClick={() => {
                            if (!d.fixed) setEditing(cmd);
                          }}
                          data-keybinding-edit={cmd.id}
                          // 保留键不可改:disabled(Tab 不可达)+ invisible 占位(各行键帽列对齐),同未覆盖时的重置按钮。
                          disabled={d.fixed}
                          className={d.fixed ? 'shrink-0 pointer-events-none invisible' : 'shrink-0'}
                        >
                          {EDIT_HOTKEY_ICON}
                        </IconButton>
                        <IconButton
                          size="xs"
                          title={t('keybindings.reset_default', {
                            // 与 tooltip / 命令面板同一格式化(⇧⌘↵ / Ctrl+Shift+Enter),不显示原始串(shift+mod+enter)。
                            hotkey: defaultHotkeysOf(cmd).length > 0
                              ? defaultHotkeysOf(cmd)
                                  .map((h) => formatHotkey(h, PLATFORM))
                                  .join(' / ')
                              : unboundLabel,
                          })}
                          aria-label={t('keybindings.reset_default_for_aria', {
                            command: d.displayTitle,
                          })}
                          onClick={() => {
                            if (isOverridden) resetHotkey(cmd.id);
                          }}
                          // a11y(A12 同族):未覆盖时 disabled,避免键盘 Tab 到不可见无效按钮。
                          disabled={!isOverridden}
                          // 未覆盖:宽时 invisible 占位(键帽列对齐);列表窄(@max-md)时 hidden 让出宽度给标题。
                          // 有 override 时始终可见可达。
                          className={isOverridden ? 'shrink-0' : 'shrink-0 pointer-events-none invisible @max-md:hidden'}
                        >
                          {RESET_HOTKEY_ICON}
                        </IconButton>
                      </li>
                    </TabContextMenu>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
