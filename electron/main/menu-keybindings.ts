// 应用菜单的键位显示(对齐 VSCode:菜单键位由渲染进程的 keybinding service 解析后推给主进程,菜单随之重建)。
// renderer 推送菜单命令当前生效的主键(归一后的 hotkey:`meta+ctrl+alt+shift+<e.key 小写名>`,见 canonicalHotkey;
// 改键 / 解绑 / 冲突落败后为 null),这里换算成 Electron accelerator。accelerator 只作显示(registerAccelerator: false;
// macOS 上该选项无效,accelerator 触发的点击由 renderer 按上下文重新判定,见 MenuCommandPayload.viaKey)。
// 小键盘键不给 accelerator(VSCode keyCodes.ts toElectronAccelerator 同):Electron 能解析 num0,但 macOS 上 Chromium 把它换成
// NSMenuItem 的 keyEquivalent "0"(platform_accelerator_cocoa.mm 不带 NSEventModifierFlagNumericPad),菜单显示成 ⌘0,且主键盘的
// ⌘0 在 renderer 没处理时(终端里让出、popout 子窗不分发的地方)也会触发该项 —— 键位改写进标签(VSCode menubar.ts withKeybinding
// 的非原生键位:「重置缩放 [⌘NumPad0]」),键本身由 renderer 的快捷键分发处理。
// BDD: src/__tests__/app-menu-bar/

import { HOTKEY_NAMED_KEY_LABELS } from '../shared/hotkey-key-labels';
import { isMenuCommandId, MENU_HOTKEY_MAX, type MenuCommandId } from '../shared/window-channels';

const MAC_MODIFIERS: Readonly<Record<string, string>> = { meta: 'Command', ctrl: 'Control', alt: 'Alt', shift: 'Shift' };
const OTHER_MODIFIERS: Readonly<Record<string, string>> = { meta: 'Super', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' };

// e.key 小写名 → Electron accelerator 键名(https://www.electronjs.org/docs/latest/api/accelerator)。
const NAMED_KEYS: Readonly<Record<string, string>> = {
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  enter: 'Return',
  escape: 'Escape',
  space: 'Space',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  '+': 'Plus',
};

// 直接可用的单字符主键(字母 / 数字另判)。
const PUNCTUATION = new Set(['-', '=', '[', ']', '\\', ';', "'", ',', '.', '/', '`']);

function acceleratorKey(key: string): string | undefined {
  if (Object.hasOwn(NAMED_KEYS, key)) return NAMED_KEYS[key];
  if (/^[a-z0-9]$/.test(key)) return key.toUpperCase();
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(key)) return key.toUpperCase();
  // 小键盘键:见文件头,不作 accelerator(走 hotkeyMenuLabel)
  return PUNCTUATION.has(key) ? key : undefined;
}

/** 归一后的 hotkey → Electron accelerator;无法表示(未知修饰键 / 主键)→ undefined(菜单项改在标签里写键位,见 hotkeyMenuLabel)。 */
export function hotkeyToAccelerator(canonical: string, isMac: boolean): string | undefined {
  const parts = canonical.split('+');
  // 主键本身是 '+'(canonical 'meta++'):split 得到末尾两个空段
  const key = canonical.endsWith('++') ? '+' : parts.pop();
  if (canonical.endsWith('++')) parts.splice(parts.length - 2);
  if (!key) return undefined;
  const names = isMac ? MAC_MODIFIERS : OTHER_MODIFIERS;
  const out: string[] = [];
  for (const mod of parts) {
    if (!Object.hasOwn(names, mod)) return undefined;
    out.push(names[mod]!);
  }
  const k = acceleratorKey(key);
  return k === undefined ? undefined : [...out, k].join('+');
}

// 标签里的键位文字(同 renderer formatHotkey,VSCode keybindingLabels.ts Ctrl-Shift-Alt-Meta:mac ⌃⇧⌥⌘ 紧排,其它 Ctrl+Shift+Alt+Meta,
// Meta 键名同 VSCode UILabelProvider:Windows `Windows`、Linux `Super`;
// 小键盘键 = VSCode uiLabel NumPad0 / NumPad_Add)。accelerator 里的修饰键顺序不影响显示(macOS 菜单由系统按 ⌃⌥⇧⌘ 绘制,
// Windows / Linux 由 Chromium Accelerator::GetShortcutText 按固定顺序生成),故只改这里的标签文字。
const LABEL_ORDER = ['ctrl', 'shift', 'alt', 'meta'] as const;
const MAC_LABELS: Readonly<Record<string, string>> = { ctrl: '⌃', alt: '⌥', shift: '⇧', meta: '⌘' };
const OTHER_LABELS: Readonly<Record<string, string>> = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Super' };
const WINDOWS_LABELS: Readonly<Record<string, string>> = { ...OTHER_LABELS, meta: 'Windows' };

/** 主键的标签文字(同 renderer formatHotkey 的 formatPart)。 */
function keyLabelOf(key: string): string {
  const m = /^numpad(?:([0-9])|_([a-z]+))$/.exec(key);
  if (m) return m[1] !== undefined ? `NumPad${m[1]}` : `NumPad_${m[2]!.charAt(0).toUpperCase()}${m[2]!.slice(1)}`;
  if (Object.hasOwn(HOTKEY_NAMED_KEY_LABELS, key)) return HOTKEY_NAMED_KEY_LABELS[key]!;
  // 单字符只把 a–z 转大写(ü / § 原样);其它多字符键名大写
  if ([...key].length === 1) return key >= 'a' && key <= 'z' ? key.toUpperCase() : key;
  return key.toUpperCase();
}

/**
 * Electron 菜单表示不了、只能写进标签的键位(小键盘键,及 accelerator 无对应键名的键:⌘ü / ⌘§ / CapsLock / 媒体键 …)的显示文字;
 * 可作 accelerator / 含未知修饰键 → undefined。VSCode menubarControl.getMenubarKeybinding:取不到 electron accelerator 时退回
 * 非原生的键位标签(withKeybinding 写成「标签 [键位]」)。
 */
export function hotkeyMenuLabel(
  canonical: string,
  isMac: boolean,
  isWindows: boolean = process.platform === 'win32',
): string | undefined {
  if (hotkeyToAccelerator(canonical, isMac) !== undefined) return undefined;
  const parts = canonical.split('+');
  const key = parts.pop() ?? '';
  if (key === '' || parts.some((mod) => !Object.hasOwn(MAC_LABELS, mod))) return undefined;
  const names = isMac ? MAC_LABELS : isWindows ? WINDOWS_LABELS : OTHER_LABELS;
  const mods = LABEL_ORDER.filter((mod) => parts.includes(mod)).map((mod) => names[mod]!);
  return [...mods, keyLabelOf(key)].join(isMac ? '' : '+');
}

let current: ReadonlyMap<MenuCommandId, string> = new Map();

/**
 * 记下 renderer 推送的生效键位(整表替换;未登记的 id / 非字符串 / 超长值忽略)。返回是否有变化(有变化才重建菜单)。
 */
export function setMenuKeybindings(raw: Readonly<Record<string, unknown>>): boolean {
  const next = new Map<MenuCommandId, string>();
  for (const [id, hotkey] of Object.entries(raw)) {
    if (!isMenuCommandId(id) || typeof hotkey !== 'string' || hotkey.length === 0 || hotkey.length > MENU_HOTKEY_MAX) continue;
    next.set(id, hotkey);
  }
  const changed = next.size !== current.size || [...next].some(([id, hotkey]) => current.get(id) !== hotkey);
  current = next;
  return changed;
}

/** 菜单命令当前显示的 accelerator(未推送 / 未绑定 / 无法表示 → undefined)。 */
export function menuAcceleratorOf(id: MenuCommandId, isMac: boolean = process.platform === 'darwin'): string | undefined {
  const hotkey = current.get(id);
  return hotkey === undefined ? undefined : hotkeyToAccelerator(hotkey, isMac);
}

/** 菜单命令要写进标签的键位(当前生效键位是小键盘键时;否则 undefined)。 */
export function menuKeyLabelOf(id: MenuCommandId, isMac: boolean = process.platform === 'darwin'): string | undefined {
  const hotkey = current.get(id);
  return hotkey === undefined ? undefined : hotkeyMenuLabel(hotkey, isMac);
}

/** 菜单项标签带上非原生键位(VSCode menubar.ts withKeybinding:`标签 [键位]`)。 */
export function withMenuKeyLabel(label: string, keyLabel: string | undefined): string {
  return keyLabel ? `${label} [${keyLabel}]` : label;
}
