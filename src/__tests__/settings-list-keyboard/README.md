# settings-list-keyboard(设置页 ↑↓ 在设置项之间移动)

行为契约:**设置页的设置项列表可以只用键盘逐项浏览** —— 对齐 VSCode 设置编辑器(settingsEditor2 的设置树 +
preferences.contribution 的 `settings.action.*` 焦点命令)。

## 参考(VSCode)

- `src/vs/workbench/contrib/preferences/browser/preferences.contribution.ts`
  - `settings.action.focusSettingsFromSearch`:搜索框 ↓ → 设置列表(`focusFirstSettingFromSearch`);
    `settings.action.focusSettingsFromSearchOnEnter`:搜索框 Enter 同。
  - `settings.action.focusSearchFromSettings`:第一行(`settingFirstRowFocus`)上 ↑ → 搜索框。
  - `settings.action.focusSettingControl`:行(`settingRowFocus`)上 Enter → 该行的设置控件。
  - `settings.action.focusLevelUp`:Esc 逐级上移 —— 控件 → 行,行 → 目录(TOC),目录 → 搜索框。
- `src/vs/workbench/contrib/preferences/browser/settingsEditor2.ts`:点击 / Tab 进控件时该行成为列表焦点
  (`onDidFocusSetting` → `settingsTree.setFocus`)。
- `src/vs/base/browser/ui/list/listWidget.ts` KeyboardController:↑↓ 移动行焦点后把 DOM 焦点放回列表(行),
  来自 input / textarea 的按键不处理(输入框自己的 ↑↓)。VSCode 的枚举下拉框自己吃掉 ↑↓(macOS 上打开下拉)。

## 行为

| 焦点在 | 按键 | 结果 |
|---|---|---|
| 搜索框 | ↓ / Enter | 焦点到列表第一行(无行则不动) |
| 行 | ↓ / ↑ | 下一行 / 上一行;最后一行 ↓ 不动;**第一行 ↑ → 搜索框** |
| 行 | Enter | 该行的编辑控件(开关 / 分段控件当前选中项 / 输入框) |
| 行 | Esc | 当前分类的导航项;搜索中导航禁用 → 搜索框 |
| 行内开关 / 按钮(不自用 ↑↓ 的控件) | ↓ / ↑ | 焦点到下一行 / 上一行(行本身;到头则停在本行) |
| 行内输入框(数字 / 文本) | ↑ / ↓ | 不处理(数字框步进、文本框光标) |
| 行内分段控件(radiogroup) | ↑ / ↓ | 不处理:仍按 WAI-ARIA radio 切换选项(同 VSCode 枚举下拉框自用 ↑↓) |
| 行内任意控件 | Esc | 焦点回到本行 |
| 导航项 | Esc | 搜索框 |

- 带 ⌘ / Ctrl / Alt / Shift 的方向键与 Enter、输入法组字中的按键都不处理(交给全局快捷键 / 输入法)。
- 行可聚焦(`tabIndex=-1`,不进 Tab 序),`role="group"`、可访问名 = 设置标题、描述 = 设置描述,读屏到行即读出是哪项;
  行获焦画内嵌 focus-ring(外链受信域名行同)。

## 刻意差异

- VSCode 只把焦点行的控件放进 Tab 序(`updateSettingTabbable`);这里所有控件仍可 Tab 到(不改既有 Tab 行为)。
- 不做 VSCode 的 ← 去目录、PageUp / PageDown / Home / End(只做 ↑↓ 与 Enter / Esc 层级)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/settings/settings-list-keyboard.ts` | 行选择器、控件选择器、列表按键处理(纯 DOM,无 React) |
| `src/plugins/settings/SettingsPanel.tsx` | 搜索框 ↓ / Enter、内容区按键委托、导航 Esc |
| `src/plugins/settings/SettingItemRow.tsx` / `TrustedDomainsSettingRow.tsx` | 行的 role / 可访问名 / focus-ring |

## 规范

- `settings-list-keyboard.spec.tsx`
- e2e:`tests/e2e/settings-panel.spec.ts`「键盘 ↑↓ 在设置项之间移动」
