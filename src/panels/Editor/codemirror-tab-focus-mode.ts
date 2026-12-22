// 切换常驻「Tab 移动焦点」(VSCode editor.action.toggleTabFocusMode:mac ⌃⇧M、其它 ⌃M;切换后 alert 播报)。
// CodeMirror basicSetup 自带的绑定(`{ key: "Ctrl-m", mac: "Shift-Alt-m", run: toggleTabFocusMode }`)在 macOS 上永远匹配不上:
// 真实 ⇧⌥M 的 event.key 是「Â」,而 @codemirror/view 的 runHandlers 在 macOS 对只带 ⌥ 的组合不做 keyCode 回退。
// 这里认 mac ⌃⇧M(VSCode)与 ⇧⌥M(CodeMirror 原键位,保留),其它平台 ⌃M;主键同全局快捷键(event-hotkey-key):
// 字母按布局字符 e.key(VSCode macLinuxKeyboardMapper 把 KeyCode.KeyM 映射到当前布局打出 m 的键,AZERTY 标 M 的键),
// 仅当 ⌥ 改写了字符 / 非拉丁布局 / 死键时按物理键 KeyM。basicSetup 里的同命令绑定由 withoutTabFocusModeKeys 去掉(唯一切换入口,
// 播报与 tabFocusOn 不失步)。用户把同一组合绑给别的命令时让出(VSCode 用户键位压过默认键位):不处理、不 preventDefault。
// 刻意差异:VSCode 的模式全局共享(TabFocus),这里按编辑器视图(CodeMirror setTabFocusMode),重开 / 切换 tab 后为关。
// BDD: src/__tests__/keyboard-focus-parity/

import { Prec, type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, type KeyBinding } from '@codemirror/view';
import { acceptCompletion } from '@codemirror/autocomplete';
import { toggleTabFocusMode as cmToggleTabFocusMode } from '@codemirror/commands';
import { t } from '@/i18n';
import { announce } from '@/lib/announce';
import { isMacRuntime } from '@/lib/path-cross';
import { coApp } from '@/plugins/co-app';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { winningCommandFor, yieldEditorKeyToCommand } from '@/plugins/command-palette/useCommandHotkeys';

/** 主键是否 M:ASCII 字母按 e.key;⌥ 改写的字符、非 ASCII 字符(非拉丁布局)、死键按物理键 KeyM。 */
function isMKey(e: KeyboardEvent): boolean {
  const key = e.key;
  if (key.length === 1 && /[a-z]/i.test(key)) return key === 'm' || key === 'M';
  if (e.code !== 'KeyM') return false;
  return key === 'Dead' || key === 'Unidentified' || (key.length === 1 && (e.altKey || key.charCodeAt(0) >= 128));
}

/** 是否切换「Tab 移动焦点」的键(mac ⌃⇧M / ⇧⌥M,其它 ⌃M)。 */
export function isToggleTabFocusModeKey(e: KeyboardEvent, mac: boolean = isMacRuntime()): boolean {
  if (e.metaKey || e.isComposing || !isMKey(e)) return false;
  if (mac) return e.shiftKey && e.ctrlKey !== e.altKey;
  return e.ctrlKey && !e.shiftKey && !e.altKey;
}

/** 按键是否被用户自定义的快捷键占用(在分发表里胜出的命令有用户键位)。 */
function isUserBoundHotkey(e: KeyboardEvent): boolean {
  const overrides = useKeybindingsStore.getState().overrides;
  const winner = winningCommandFor(e, coApp.commands.getAll(), undefined, overrides);
  return winner !== undefined && Object.hasOwn(overrides, winner.id);
}

/** 去掉 CodeMirror 自带的 toggleTabFocusMode 绑定(改由 tabFocusModeToggle 处理)(纯函数)。 */
export function withoutTabFocusModeKeys(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.filter((b) => b.run !== cmToggleTabFocusMode);
}

// 常驻模式只由这里切换(@codemirror/view 6.41 没有读取 tab 焦点模式的公开 API;Esc 后的临时模式不覆盖常驻开,
// 且在下一个非 Tab 键前已结束)。
const tabFocusOn = new WeakMap<EditorView, boolean>();

/** 切换常驻「Tab 移动焦点」并读屏播报(VSCode toggle.tabMovesFocus.on / off)。 */
export function toggleTabFocusMode(view: EditorView): boolean {
  const on = !tabFocusOn.get(view);
  tabFocusOn.set(view, on);
  view.setTabFocusMode(on);
  announce(t(on ? 'editor.tab_focus.on' : 'editor.tab_focus.off'), { politeness: 'assertive', doc: view.dom.ownerDocument });
  return true;
}

// 常驻模式开着时补全列表开着 Tab 仍接受补全(VSCode acceptSelectedSuggestion 的 when 不含 !editorTabMovesFocus):@codemirror/view
// 在 tab 焦点模式下遇到 Tab 直接返回、键表与 domEventHandlers 都不运行,故在编辑器根节点捕获阶段先处理。
// BDD: src/__tests__/editor-completion-keys/
const acceptCompletionInTabFocusMode = ViewPlugin.define((view) => {
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!tabFocusOn.get(view) || e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (isUserBoundHotkey(e) || !acceptCompletion(view)) return;
    e.preventDefault();
  };
  view.dom.addEventListener('keydown', onKeyDown, true);
  return { destroy: () => view.dom.removeEventListener('keydown', onKeyDown, true) };
});

export const tabFocusModeToggle: Extension = [
  Prec.highest(
    EditorView.domEventHandlers({
      keydown(e, view) {
        if (!isToggleTabFocusModeKey(e) || isUserBoundHotkey(e)) return false;
        e.preventDefault();
        return toggleTabFocusMode(view);
      },
    }),
  ),
  acceptCompletionInTabFocusMode,
];

/**
 * 编辑器类命令的快捷键压过 CodeMirror 自带键表(VSCode 快捷键先于编辑器输入处理):用户把编辑器命令改绑到 ⇧Enter / Backspace /
 * Tab 等 CodeMirror 自己处理的键时,CodeMirror 不处理,交给全局分发执行命令(此前插入换行、命令不执行)。
 * BDD: src/__tests__/editor-text-commands/
 */
export const editorCommandKeysFirst: Extension = Prec.highest(
  EditorView.domEventHandlers({
    keydown(e) {
      return yieldEditorKeyToCommand(e, coApp.commands.getAll());
    },
  }),
);
