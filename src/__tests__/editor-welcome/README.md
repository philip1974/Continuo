# EditorWelcome(无 tab 占位)

行为契约:**编辑区无 tab 时显示「未打开文件」+ VSCode 空编辑区水印式的下一步入口(按钮 + 实际快捷键)。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/EditorWelcome.tsx` | UI |

## 关键行为

- 标题「未打开文件」,aria-hidden 装饰图标 svg。
- 无工作区(VSCode `editorGroupWatermark.ts` emptyWindowEntries 的顺序):「显示所有命令 ⇧⌘P」(打开命令面板)、
  「打开最近的文件夹 ⌃R」(`workbench.action.openRecent`)、「打开文件」(`workbench.action.files.openFile`,无默认键)、
  「打开文件夹 ⌘O」(`workbench.action.files.openFolder`)、「新建无标题文本文件 ⌘N」(`workbench.action.files.newUntitledFile`)。
  VSCode mac 把打开文件 / 文件夹合成「打开文件或文件夹 ⌘O」一项;Continuo 的 ⌘O 是打开文件夹,两项分开列。
  除打开文件夹外的三项命令未注册时不列。不再提示「在资源管理器中单击文件打开」(无工作区时资源管理器里没有文件可点)。
- 有工作区:「转到文件 ⌘P」(打开 Quick Open)、「在文件中查找 ⇧⌘F」(执行已注册的 `workbench.action.findInFiles`)、
  「新建终端 ⌘T」(执行已注册的 `terminal.new`)、「显示所有命令 ⇧⌘P」(VSCode 有工作区的水印同样列 Find in Files /
  Toggle Terminal,首次使用时全局搜索与终端也有入口)。这两项的命令未注册时不列(注册后补上:订阅命令注册表)。
- 各项文案 = 对应命令标题去掉末尾「…」(VSCode 水印同款),三语一致:打开文件夹 ↔ `commands.file.open_folder.title`、
  打开文件 ↔ `commands.file.open_file.title`、打开最近的文件夹 ↔ `commands.file.open_recent.title`、
  新建无标题文本文件 ↔ `commands.file.new_untitled.title`、
  转到文件 ↔ `commands.quick_open.title`、显示所有命令 ↔ `commands.show_commands.title`、
  在文件中查找 ↔ `commands.search.find_in_files.title`、新建终端 ↔ `commands.terminal.new.title`。
- 每项是可聚焦的 design `Button`(键盘可达);快捷键 KeyCap 按平台渲染(mac ⌘ / 其它 Ctrl)。
- 除转到文件 / 显示所有命令外,各项快捷键取实际生效绑定(快捷键设置改键后跟随,解绑、被别的命令抢占(冲突落败)后
  不显示,同命令面板 `isHotkeyShadowed`);⌘P / ⇧⌘P 是不可改绑的保留键。
- 名称被截断(窄组 / 长文案)时悬停显示全文(第 283 轮 B2):`title` 挂在名称上而非按钮(按钮可访问名已含名称 + 快捷键,不重复朗读)。
- 三语(en / zh / ko)。
- 矮 / 窄空间(小窗口、放大、拆分出的小组;VSCode `editorgroupview.css` 水印空间不足时隐藏快捷项、不溢出):内容不溢出
  容器、不盖住 dock tab;先隐藏装饰图标(不压扁),再从末尾起整行隐藏放不下的快捷项;标签被键帽挤到不足约 3 字宽
  (且不是整条标签)的行整行隐藏,不只剩键帽。隐藏的行折叠为 0 高 + 不可见 + `inert`(不可聚焦);窗口变大后恢复。
  取舍算法 `welcome-fit.ts`(`welcome-fit.spec.ts`),组件接线(`editor-welcome.spec.tsx`),真实布局
  (e2e `editor-welcome-small-space.spec.ts`:400×270、800×600 放大 +3)。空编辑器组移到 popout 子窗后按子窗的
  ResizeObserver 重新观察(所在窗口 `hostWindow` 变化时重建;主窗的观察者观察子窗元素要等主窗下一次渲染才派发)。

## 刻意差异(布局)

- VSCode 按组高 ≤ 478px 一刀切隐藏全部快捷项;Continuo 逐行取舍,放得下的行仍显示。
