// 键盘事件 → 快捷键主键(录制 KeybindingCaptureModal.eventToCombo 与匹配 useCommandHotkeys 共用)。
//
// 对齐 VSCode:keybinding 记「基础键 + 修饰键」(`shift+/` 而非 `?`,mac ⌥K 是 `alt+k` 而非 `˚`)。VSCode 按 scanCode
// 经系统键盘布局推出基础键;这里不读系统布局,只在 e.key 已被修饰键「变形」或数字行产出非数字字符(AZERTY)时
// 按 e.code 取 US 布局基础键,其余仍用 e.key —— 非 US 布局下普通字母 / 布局字符(德语 ü、QWERTZ 的 z)不回归。
//
// BDD: src/__tests__/hotkey-physical-key/

import { lowerIfNeeded } from '../../../electron/shared/lower-if-needed';

/** e.code → US 布局基础键(VSCode 的 US 回退表同义)。 */
const US_CODE_KEYS: ReadonlyMap<string, string> = new Map([
  ...Array.from({ length: 26 }, (_, i): [string, string] => {
    const ch = String.fromCharCode(97 + i);
    return [`Key${ch.toUpperCase()}`, ch];
  }),
  ...Array.from({ length: 10 }, (_, i): [string, string] => [`Digit${i}`, String(i)]),
  ['Minus', '-'],
  ['Equal', '='],
  ['BracketLeft', '['],
  ['BracketRight', ']'],
  ['Backslash', '\\'],
  ['Semicolon', ';'],
  ['Quote', "'"],
  ['Backquote', '`'],
  ['Comma', ','],
  ['Period', '.'],
  ['Slash', '/'],
]);

/**
 * US 布局没有的物理键(ISO 键盘 Z 左边的键、JIS 的ろ / ¥)→ 按 e.code 命名的键名(VSCode 按扫描码区分 [IntlBackslash] 等)。
 * 只在须按物理键取时用(⇧ / ⌥ 变形、死键):否则按 ⇧ 打出的上档符号(德语 ⇧< → `>`)被录下,又被 baseKeyForShifted
 * 归一成另一个物理键(`.`)—— 录下的组合永不触发,反被 ⇧. 触发。
 */
const INTL_CODE_KEYS: ReadonlyMap<string, string> = new Map([
  ['IntlBackslash', 'intlbackslash'],
  ['IntlRo', 'intlro'],
  ['IntlYen', 'intlyen'],
]);

/** 主键盘数字行的 e.code(Digit0…Digit9)。 */
const DIGIT_CODES: ReadonlySet<string> = new Set(Array.from({ length: 10 }, (_, i) => `Digit${i}`));

/** e.code 是否主键盘数字行(Digit0…Digit9)。 */
export function isDigitRowCode(code: string): boolean {
  return DIGIT_CODES.has(code);
}

/** US 布局上档符号 → 同一物理键的基础键。 */
const US_SHIFTED_TO_BASE: ReadonlyMap<string, string> = new Map([
  ['!', '1'], ['@', '2'], ['#', '3'], ['$', '4'], ['%', '5'],
  ['^', '6'], ['&', '7'], ['*', '8'], ['(', '9'], [')', '0'],
  ['_', '-'], ['+', '='], ['{', '['], ['}', ']'], ['|', '\\'],
  [':', ';'], ['"', "'"], ['~', '`'], ['<', ','], ['>', '.'], ['?', '/'],
]);

/**
 * 含 shift 的快捷键主键归一:US 上档符号 → 基础键(`mod+shift+?` ≡ `mod+shift+/`)。旧版按 e.key 录下 / 手写的上档写法
 * 与现在录到的基础键写法在运行时匹配、冲突检测里视为同一个键。不含 shift 时原样返回。
 */
export function baseKeyForShifted(lowerKey: string, hasShift: boolean): string {
  return hasShift ? (US_SHIFTED_TO_BASE.get(lowerKey) ?? lowerKey) : lowerKey;
}

function isAsciiLetter(code: number): boolean {
  const lower = code | 32;
  return lower >= 97 && lower <= 122;
}

/**
 * 小键盘 e.code → VSCode 键名(numpad0…numpad9 / numpad_multiply …):与主键盘的 1 / * 是不同的键。
 * 只在小键盘产出字符时用(NumLock 关闭时产出 End / ArrowDown 等命名键,按命名键;NumpadEnter / NumpadEqual 不在表内,
 * VSCode 同样当 Enter / = 处理)。
 */
const NUMPAD_CODE_KEYS: ReadonlyMap<string, string> = new Map([
  ...Array.from({ length: 10 }, (_, i): [string, string] => [`Numpad${i}`, `numpad${i}`]),
  ['NumpadMultiply', 'numpad_multiply'],
  ['NumpadAdd', 'numpad_add'],
  ['NumpadSubtract', 'numpad_subtract'],
  ['NumpadDecimal', 'numpad_decimal'],
  ['NumpadDivide', 'numpad_divide'],
]);

const NON_LATIN_LETTER = /^(?!\p{Script=Latin})\p{L}$/u;
const LETTER_CODE = /^Key[A-Z]$/;

/**
 * 非拉丁字母布局(俄语 / 希腊语 …)的字母键:VSCode macLinuxKeyboardMapper 的 missingLatinLettersOverride 在布局不产出 a–z 时
 * 把 KeyA–KeyZ 按扫描码当拉丁字母(Windows 按虚拟键码本就如此),俄语 Ctrl+ы 即 ctrl+s。拉丁扩展字母(ü / ı)仍是布局字符。
 */
export function isNonLatinLetterOnLetterKey(key: string, code: string): boolean {
  return typeof code === 'string' && LETTER_CODE.test(code) && NON_LATIN_LETTER.test(key);
}

/** e.key 不给字符、只能按 e.code 解析的键名(死键 / 无法识别 / 输入法处理中)。 */
export function isUnresolvedKeyName(key: string): boolean {
  return key === 'Dead' || key === 'Unidentified' || key === 'Process';
}

/** 空格键的 e.key:' ',mac ⌥Space 为不换行空格 U+00A0。 */
function isSpaceKey(key: string): boolean {
  return key === ' ' || key === '\u00a0';
}

/**
 * 事件的主键若须按物理键取(⌥ / ⇧ 变形字符、死键),返回 e.code 推出的 US 基础键;否则 undefined(用 e.key 小写)。
 * 空格归一为 VSCode 键名 space(e.key 是空白,快捷键串里不可表示);小键盘字符键取 VSCode numpad 键名。
 * 单独导出供热路径复用已算好的 e.key 小写(useCommandHotkeys 每次按键只小写一次)。
 */
export function physicalHotkeyKey(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'shiftKey'>,
): string | undefined {
  const key = e.key;
  if (isSpaceKey(key)) return 'space';
  const first = key.charCodeAt(0);
  if (key.length === 1 && first < 128 && typeof e.code === 'string') {
    const numpad = NUMPAD_CODE_KEYS.get(e.code);
    if (numpad !== undefined) return numpad;
  }
  // 不按 ⇧ 打出的 `+`(德语 / 瑞士 / 西班牙 / 意大利 / 北欧布局主键盘的 + 键):`+` 是快捷键串的分隔符写不出,此前录不进、匹配不上
  //(Windows Ctrl++ 不放大)。取 `=`:VSCode Windows 按虚拟键码,这个键是 VK_OEM_PLUS = KeyCode.Equal(德语 Ctrl++ 即 ctrl+=)。
  // 不取物理键(BracketRight → `]`):mac 上 ⌘+ 会变成缩进。按着 Alt 同样(Windows / Linux 的 Alt 不改字符,同一物理键;此前 Alt++ 录成
  // `alt+]`,与 Ctrl++ 的 `ctrl+=` 不是同一个键)
  // 数字行打出的 `+`(捷克 / 斯洛伐克布局 Digit1)不是这个键:走下面的物理数字(VSCode Windows 为 VK_1,AZERTY 同规则)
  if (key === '+' && !e.shiftKey && !DIGIT_CODES.has(e.code)) return '=';
  let physical: boolean;
  if (key.length > 1 && first < 128) {
    // 命名键(Enter / ArrowUp / F6 …)原样;死键 / 无法识别 → 物理键。
    // Process:中日韩输入法开着时的按键(VSCode 按 e.code 解析,同死键)
    physical = isUnresolvedKeyName(key);
  } else if (isAsciiLetter(first)) {
    physical = false;
  } else {
    // ⌥ 改写了字符(mac Option 层);⇧ + ASCII 数字 / 符号得到上档符号。无 ⌥ 的非 ASCII 字符是布局本身的字符,保留。
    // 数字行产出非数字字符(AZERTY & é " …)→ 物理数字:VSCode macLinuxKeyboardMapper 把剩余的物理 Digit1–0 无条件注册为
    // 数字键码(Windows 按虚拟键码同样是数字),AZERTY ⌃& 触发 ctrl+1。
    physical =
      e.altKey ||
      (e.shiftKey && first < 128) ||
      (DIGIT_CODES.has(e.code) && (first < 48 || first > 57)) ||
      isNonLatinLetterOnLetterKey(key, e.code);
  }
  return physical && typeof e.code === 'string' ? (US_CODE_KEYS.get(e.code) ?? INTL_CODE_KEYS.get(e.code)) : undefined;
}

/**
 * 非 US 布局按 ⇧ 打出的 ASCII 符号(德语 ⇧7 → `/`、法语 ⇧. → `/`)作为「无 ⇧」组合的主键候选:德语 ⇧⌘7 触发 `mod+/`
 *(VSCode macLinuxKeyboardMapper 按布局把 CtrlCmd+/ 解析为 ⇧⌘7)。只在精确物理键无命中时用(见 firstMatchingBinding)。
 * 符号是 e.code 的 US 基础字符或 US 上档字符(US 布局 ⇧/ → `?`)、e.code 不在 US 表、按着 ⌥、字母 / 数字时不产生候选。
 * 录制不用它(仍记物理键)。
 */
export function layoutShiftedSymbolKey(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'shiftKey'>,
): string | undefined {
  const key = e.key;
  if (!e.shiftKey || e.altKey || key.length !== 1) return undefined;
  const c = key.charCodeAt(0);
  if (c <= 32 || c >= 127 || isAsciiLetter(c) || (c >= 48 && c <= 57)) return undefined;
  const usBase = typeof e.code === 'string' ? US_CODE_KEYS.get(e.code) : undefined;
  // e.code 不在 US 表(IntlBackslash、缺 code 的合成事件)无从判断是否布局字符 → 不产生候选
  if (usBase === undefined || key === usBase || US_SHIFTED_TO_BASE.get(key) === usBase) return undefined;
  return key;
}

/**
 * 匹配时的旧写法兜底主键(旧版按 e.key 录下的 alt+˚ / alt+dead 等)。小键盘键与空格不兜底:小键盘与主键盘是不同的键
 *(VSCode 同),⌘Numpad1 不再触发 mod+1;空格的 e.key 是空白,旧写法本就不可表示。
 */
export function legacyHotkeyKey(e: Pick<KeyboardEvent, 'key'>, physical: string | undefined): string {
  return physical === 'space' || physical?.startsWith('numpad') ? physical : lowerIfNeeded(e.key);
}

/** 事件的快捷键主键(已小写)。 */
export function eventHotkeyKey(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'shiftKey'>,
): string {
  return physicalHotkeyKey(e) ?? lowerIfNeeded(e.key);
}
