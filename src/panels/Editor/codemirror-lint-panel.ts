// 诊断面板(basicSetup 的 ⇧⌘M / Ctrl+Shift+M 打开的 CodeMirror lint 面板)的焦点补强:
// - 点「×」(鼠标或键盘 Space / Enter)关闭后焦点回到编辑器正文:@codemirror/lint 的关闭按钮只 closeLintPanel、不 view.focus()
//  (Esc / Enter 才会),获焦的按钮随面板移除,焦点丢到 body。VSCode 关闭面板聚焦活动编辑器;CodeMirror closeSearchPanel 同理
//  (焦点在面板内时 view.focus())。
// - 诊断列表获焦时再按 ⇧⌘M 关闭面板并聚焦编辑器(VSCode 问题面板获焦时 ⇧⌘M 关闭面板;可见未获焦时聚焦它 = CodeMirror
//   openLintPanel 原有行为)。CodeMirror 键表只挂在正文(contentDOM)上,面板里的按键到不了 → 在编辑器根上按 'lint-panel'
//   作用域的键表分发(runScopeHandlers,沿用 CodeMirror 的键名 / Mod 平台映射)。
// @codemirror/lint 不是本项目的直接依赖(取法同 codemirror-language-commands):关闭经面板自己的关闭按钮。
// 面板在 contentDOM 之外(EditorView.domEventHandlers 收不到),监听挂在编辑器根(view.dom)上。
// BDD: src/__tests__/editor-language-commands/(诊断面板)

import { ViewPlugin, keymap, runScopeHandlers, type Command } from '@codemirror/view';
import type { Extension } from '@codemirror/state';

const SCOPE = 'lint-panel';
const PANEL = '.cm-panel-lint';

/** 关闭诊断面板并聚焦编辑器(经面板的关闭按钮)。 */
const closeLintPanelAndFocus: Command = (view) => {
  const close = view.dom.querySelector<HTMLButtonElement>(`${PANEL} button[name=close]`);
  if (!close) return false;
  close.click();
  view.focus();
  return true;
};

const inPanel = (target: EventTarget | null): target is Element => target instanceof Element && target.closest(PANEL) !== null;

const panelListeners = ViewPlugin.define((view) => {
  const onKeydown = (e: KeyboardEvent): void => {
    if (!e.defaultPrevented && inPanel(e.target) && runScopeHandlers(view, e, SCOPE)) e.preventDefault();
  };
  // 冒泡到根时按钮的 onclick 已关闭面板(按钮已脱离文档,closest 仍按其自身祖先链判断)
  const onClick = (e: MouseEvent): void => {
    if (!(e.target instanceof Element) || !e.target.matches(`${PANEL} button[name=close]`)) return;
    const active = view.dom.ownerDocument.activeElement;
    if (!active || active === view.dom.ownerDocument.body || !active.isConnected) view.focus();
  };
  view.dom.addEventListener('keydown', onKeydown);
  view.dom.addEventListener('click', onClick);
  return {
    destroy() {
      view.dom.removeEventListener('keydown', onKeydown);
      view.dom.removeEventListener('click', onClick);
    },
  };
});

export const lintPanelFocus: Extension = [
  keymap.of([{ key: 'Mod-Shift-m', run: closeLintPanelAndFocus, scope: SCOPE, preventDefault: true }]),
  panelListeners,
];
