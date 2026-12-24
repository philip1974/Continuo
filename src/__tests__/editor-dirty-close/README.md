# 关闭未保存的编辑器 tab(保存 / 不保存 / 取消)

行为契约:**关闭脏 tab 时弹 VSCode 式确认框「是否要保存对 X 的更改?」,三个按钮:保存(主按钮、初始焦点)/
不保存 / 取消。保存成功后关闭;保存遇磁盘已被外部修改走已有「覆盖」确认,确认覆盖并写盘成功后关闭;
保存失败不关闭、弹错误提示。不保存 = 丢弃改动直接关闭;取消 = 什么都不做。**

对照 VSCode:关闭脏编辑器弹 "Do you want to save the changes you made to X?",按钮 Save / Don't Save / Cancel,
默认按钮 Save;保存失败编辑器保持打开。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/EditorPanel.tsx` | 确认框接线、保存后关闭 |
| `src/lib/ConfirmDialog.tsx` | 可选第三按钮(alternativeLabel / onAlternative) |

## 规范文件

- `dirty-close-save.spec.tsx`

## 关键行为

- 关闭脏 tab → 确认框:按钮顺序 [不保存, 取消, 保存],初始焦点在「保存」
- 保存 → 写盘当前内容 → tab 关闭
- 保存遇外部修改(EDITOR_DISK_CHANGED)→ 弹「覆盖」确认,tab 保持打开;点覆盖 → force 写盘 → tab 关闭;
  覆盖框取消 → tab 保持打开且仍脏
- 保存失败 → tab 保持打开(仍脏)+ 错误提示
- 不保存 → 不写盘,tab 关闭
- 关闭的脏 tab 不是活动 tab(点它的 × / 中键):确认框弹出前先切到该 tab(编辑区显示它),取消后停在该 tab;单个与批量同
  (VSCode editorGroupView.doHandleCloseConfirmation:询问前 `!activeEditor.matches(editor)` 则 doOpenEditor)。
  `tests/e2e/editor-tab-close-no-reveal.spec.ts`

- 确认框开着时前提变了(第 137 轮):冲突 / 写保护确认框所指的文档在别处变干净(保存 / 还原)或 tab 已关 → 框收起(来自关闭批次的按最新状态继续);组内批量关闭的合并框点「不保存」时,框开着才变脏、没列进框的 tab 改为逐个确认,不随批关掉。

- 第 138 轮复审:单 tab 关闭框(批量关闭里只有一个脏的)开着时,这批里已被跳过的干净 tab 变脏 → 点「不保存」后补回逐个确认;冲突框与写保护框并存时,各自只在自己的文档变干净 / 关掉时收起。

- 第 139 轮复审:批量关闭在**关闭前统一复查**整批 —— 仍脏而用户没在确认框里同意丢弃的 tab(框开着 / 保存 / 还原读盘期间才变脏)逐个确认;已点过「不保存」的记为已同意,不再回头问(此前的补回写法会来回问、永远关不掉)。冲突框「放弃更改并重新加载」没还原成(读盘期间又输入)时同样重新确认,不连同新输入关掉。
