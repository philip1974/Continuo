// 切换常驻「Tab 移动焦点」(VSCode editor.action.toggleTabFocusMode:mac ⌃⇧M、其它 ⌃M;切换后 alert 播报)。
// CodeMirror basicSetup 自带的绑定(`{ key: "Ctrl-m", mac: "Shift-Alt-m", run: toggleTabFocusMode }`)在 macOS 上永远匹配不上:
// 真实 ⇧⌥M 的 event.key 是「Â」,而 @codemirror/view 的 runHandlers 在 macOS 对只带 ⌥ 的组合不做 keyCode 回退。
// 这里按物理键(event.code === 'KeyM')认:mac ⌃⇧M(VSCode)与 ⇧⌥M(CodeMirror 原键位,保留),其它平台 ⌃M;
// 优先于 basicSetup 键表处理(其它平台 basicSetup 的 Ctrl-m 不再执行,避免切两次)。
// 刻意差异:VSCode 的模式全局共享(TabFocus),这里按编辑器视图(CodeMirror setTabFocusMode),重开 / 切换 tab 后为关。
// BDD: src/__tests__/keyboard-focus-parity/

import { Prec, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { t } from '@/i18n';
import { announce } from '@/lib/announce';
import { isMacRuntime } from '@/lib/path-cross';

/** 是否切换「Tab 移动焦点」的键(mac ⌃⇧M / ⇧⌥M,其它 ⌃M;按物理键)。 */
export function isToggleTabFocusModeKey(e: KeyboardEvent, mac: boolean = isMacRuntime()): boolean {
  if (e.code !== 'KeyM' || e.metaKey || e.isComposing) return false;
  if (mac) return e.shiftKey && e.ctrlKey !== e.altKey;
  return e.ctrlKey && !e.shiftKey && !e.altKey;
}

// 常驻模式只由这里切换(Esc 后的临时模式不覆盖常驻开,且在下一个非 Tab 键前已结束)。
const tabFocusOn = new WeakMap<EditorView, boolean>();

/** 切换常驻「Tab 移动焦点」并读屏播报(VSCode toggle.tabMovesFocus.on / off)。 */
export function toggleTabFocusMode(view: EditorView): boolean {
  const on = !tabFocusOn.get(view);
  tabFocusOn.set(view, on);
  view.setTabFocusMode(on);
  announce(t(on ? 'editor.tab_focus.on' : 'editor.tab_focus.off'), { politeness: 'assertive', doc: view.dom.ownerDocument });
  return true;
}

export const tabFocusModeToggle: Extension = Prec.highest(
  EditorView.domEventHandlers({
    keydown(e, view) {
      if (!isToggleTabFocusModeKey(e)) return false;
      e.preventDefault();
      return toggleTabFocusMode(view);
    },
  }),
);
