// 选择器对话框容器(design Modal 的 role=dialog、tabIndex=-1)自身获焦 → 焦点交回搜索框(combobox)。点列表留白 / 输入框四周留白、
// 在行上按下拖出行外松开时,浏览器把焦点给最近的可获焦祖先 = 对话框容器;键盘处理(↑↓ / Enter)只挂在搜索框上,此前之后按键全部失效,
// 只有 Esc 能关。VSCode quickInputController:`addDisposableListener(container, FOCUS, () => inputBox.setFocus())`。
// 焦点落到容器里的可获焦子元素(按钮)不改。各选择器经 `<Modal onFocus={focusPickerInput}>` 挂上(Modal 自身行为不变)。
// BDD: src/__tests__/picker-shared/

import type React from 'react';

export function focusPickerInput(e: React.FocusEvent<HTMLElement>): void {
  if (e.target !== e.currentTarget) return;
  e.currentTarget.querySelector<HTMLElement>('[role="combobox"]')?.focus();
}
