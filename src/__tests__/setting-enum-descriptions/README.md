# setting-enum-descriptions(枚举设置每个选项的说明)

行为契约:**枚举(select)设置的每个选项可以带说明**(VSCode 设置 schema 的 `enumDescriptions`),设置页显示
「正在看的那个选项」的说明。

## 参考(VSCode)

- `src/vs/workbench/contrib/preferences/browser/settingsTree.ts` SettingEnumRenderer:`enumDescriptions[i]` 作为
  SelectBox 选项的 `description`。
- `src/vs/base/browser/ui/selectBox/selectBoxCustom.ts`:
  - 下拉打开时详情区(`.select-box-details-pane`,列表下方)显示**当前选中项**的说明(`updateDetail(this.selected)`);
  - 键盘移动 / 鼠标悬停(`onMouseOver` → `setFocus`)改变聚焦项时详情区换成**聚焦项**的说明(`onListFocus`);
  - 详情区高度取所有说明里最高的(`measureMaxDetailsHeight`),换说明时下拉不跳动;
  - 选项的可访问名追加说明(`label += '. ' + description`)。
- 各设置的 enumDescriptions 原文:`files.contribution.ts`(files.autoSave)、`editorOptions.ts`
  (editor.occurrencesHighlight / editor.accessibilitySupport)、`terminalConfiguration.ts`
  (terminal.integrated.confirmOnExit)、`files.contribution.ts` explorer 段(explorer.sortOrder)、
  `searchEditor.contribution.ts`(search.searchEditor.doubleClickBehaviour)、`workbench.contribution.ts`
  (workbench.editor.showTabs / workbench.activityBar.location)、welcome 页(workbench.startupEditor)。
  VSCode 没给 enumDescriptions 的(editor.cursorStyle / cursorBlinking、terminal cursorStyle、emmet、主题、语言)
  按其设置描述补写。

## 行为

- `SettingItemEnumOption` 新增可选 `description`(字面量)与 `descriptionKey`(i18n key,优先);旧插件不带也照常注册。
  注册表校验:都须是字符串,`description` ≤ 2048、`descriptionKey` ≤ id 上限,否则拒绝注册。
- 任一选项有说明时,设置项描述下方出现说明区:默认显示**当前值**的说明;鼠标悬停某个选项时显示**该选项**的说明,
  移出分段控件、或用键盘改选中项后回到当前值(VSCode 键盘移动聚焦项即换说明;此前鼠标停着时键盘改值，说明停在悬停项);改值后随之更新。当前值 / 悬停项没有说明时说明区留空。所有选项都没说明 → 不渲染说明区。
- 说明区里所有说明叠放在同一格,只显示一条(其余 `visibility: hidden`):高度取最高的那条,悬停切换不跳动布局
  (同 VSCode measureMaxDetailsHeight);隐藏的不进可访问树。
- 每个选项(radio)带 `aria-description` = 说明,读屏方向键切换时读出(同 VSCode 选项可访问名带说明)。
- 切换界面语言,`descriptionKey` 按新语言显示。
- 所有内置 select 设置的每个选项都有 `descriptionKey`,三语 catalog 齐全。

## 刻意差异

- VSCode 用下拉框,说明只在下拉打开时出现;这里枚举用常显的分段控件,说明区常显(默认当前值),悬停预览其它选项。
- 键盘:分段控件是「方向键即选中」,聚焦项 = 选中项,说明区跟随选中值即等于 VSCode 跟随聚焦项。
- terminal.integrated.confirmOnExit / explorer.sortOrder 的选项文案原本就是 VSCode 的 enumDescriptions 句子,现改为短标签
  (同 VSCode 下拉里显示的取值名),句子移到说明。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/registries/SettingItemRegistry.ts` | 类型 + 注册校验 |
| `src/design/SegmentedControl.tsx` | 选项 `description` → `aria-description`;`onHighlightChange` 报告悬停项 |
| `src/plugins/settings/SettingItemRow.tsx` | 说明区 |
| `src/plugins/settings/core-setting-specs.ts` + `electron/shared/i18n-locales/*` | 内置选项说明 |

## 规范

- `setting-enum-descriptions.spec.tsx`
- e2e:`tests/e2e/setting-segmented-control.spec.ts`「选项说明」
