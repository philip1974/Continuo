# Markdown 编辑 / 预览模式 ⌘F 查找(对齐 VSCode 编辑器 / Markdown 预览的查找)

行为契约:**Markdown 文件在编辑(Milkdown 可编辑)与预览(只读)模式下按 ⌘F(Windows / Linux Ctrl+F)打开查找条,高亮全部
匹配、显示「当前 / 总数」,Enter / ⇧Enter 在匹配间跳转并把当前匹配滚入视图,Esc 关闭并把焦点还给编辑区(选区停在当前匹配)。**
修复前 Milkdown 没有查找,⌘F 无反应。

## VSCode 参照

- 编辑器查找控件(findWidget):输入即查、高亮所有匹配,当前匹配单独强调并滚入视图(视口外时居中);Enter 下一个、⇧Enter
  上一个(循环);区分大小写 / 全字匹配 / 正则三个开关;计数「3 / 154」、无匹配「无结果」;Esc 关闭,焦点回编辑器,选区停在
  当前匹配上;已打开时再按 ⌘F 重新聚焦并全选查找词。
- Markdown 预览(webview)的查找同样是 ⌘F,只读。
- 替换(⌥⌘F)本轮不做:编辑模式只提供查找(VSCode Markdown 预览本身也只有查找;需要替换可切「源码」模式,用代码编辑器的查找替换)。

## 行为

- **入口**:焦点在 Milkdown 编辑区(编辑模式的 ProseMirror,或预览模式的只读 ProseMirror —— 预览区可聚焦,tabIndex=0)或已打开的
  查找条内时,⌘F(「查找」`actions.find` 的默认键)打开查找条并聚焦、全选查找词。按键经命令注册表分发(外层带
  `data-co-markdown-editor` → `editorFocus` 成立,见 `editor-find-keybindings`):改键后跟随新键,旧键交给新绑定的命令。焦点在正文里
  的代码块(CodeMirror)时 ⌘F 仍归代码块自己的查找面板(代码块不算 `editorFocus`)。
- **查找条**:复用终端查找条(`TerminalSearchBar`)的结构、样式与文案 —— 查找输入、计数(`role=status`)、正则 / 区分大小写 /
  全字匹配开关、上一个 / 下一个 / 关闭;计数文案同代码编辑器查找面板(`find-widget-model` 的 `formatFindCount`:「3 / 154」、
  选区不在匹配上时「154 个匹配」、「无结果」、「1000+」,空查找词不显示);窄宽收缩规则同终端(容器 < 24rem 计数只给读屏,< 20rem 只剩输入框 + 关闭);IME 组合中的
  Enter / Esc 归输入法。浮在编辑区右上角,不随正文滚动。与代码编辑器查找面板一致:输入框标签「查找」(`editor.cm.find`,
  不是终端的「搜索」);查找框 ↑ / ↓ 翻查找历史(条目与代码编辑器共享 `editorFindHistory`,翻历史位置本查找条独立;回车与关闭
  时记入)。焦点在查找框且框内有选中文字时 ⇧⌘F 带入查找词与三个选项(同代码编辑器查找面板,见 workspace-search 第 1 条)。
- **带入选区**:焦点在正文、有单行非空选区时 ⌘F 把选区文字带入查找框(全选)并查找;正则模式下转义元字符;多行选区不带入
  (沿用上次查找词)。VSCode `seedSearchStringFromSelection`。
- **F3 / ⌘G**(「查找下一个 / 上一个」的默认键,同经注册表分发、可改键):F3 / ⇧F3(mac 另有 ⌘G / ⇧⌘G;Windows / Linux 的
  Ctrl+G 是「转到行」)在正文与查找框里都跳下一个 / 上一个;
  查找条已关闭时用上次的查找词(没有则取单行选区)重新显示查找条并从选区起跳,焦点留在正文;没有可查的词时同 ⌘F。代码块内归
  CodeMirror(其 searchKeymap 自带 F3 / Mod-g)。
- **非法正则**:计数区显示「正则表达式无效」(错误色),查找框 `aria-invalid`,`new RegExp` 的错误信息作 `title`(同代码编辑器 /
  终端查找)。
- **按 tab 保留**:查找条开关、查找词与选项按 tab 记住,切走再切回(含切 编辑·预览、改界面语言重挂)恢复查找条与高亮,不动选区、
  不抢焦点;tab 关闭后丢弃(重新打开不恢复)。最多保留 50 个 tab。
- **匹配**:在每个文本块(段落 / 标题 / 列表项 / 表格单元格 / 引用…)的纯文本内匹配,可跨行内格式(粗体、链接、行内代码)边界;
  不跨块。代码块(CodeMirror 渲染,有自己的查找)与图片等非文本节点不参与。正则非法(用户正则本身不带 flag 编译失败)→ 无匹配;空匹配跳过。全字匹配:前后不是
  字母 / 数字 / 下划线(Unicode)。匹配数只收集到 1000 个即停,计数显示「1000+」(同终端查找)。
- **当前匹配**:输入 / 改选项时取光标(选区)之后的第一个匹配(没有则第一个);Enter 下一个 / ⇧Enter 上一个(循环)—— 若选区已不在
  当前匹配上(用户点过正文),从选区位置起找。只认无修饰 Enter / ⇧Enter:⌘ / ⌃ / ⌥ / ⇧⌘ 回车不跳转(同代码编辑器查找框;
  VSCode 查找控件 ⌥Enter 选中所有匹配,Markdown 查找没有该功能,不处理)。当前匹配同时成为编辑器选区(只读预览同样记录,不影响内容)并在视口外时滚到视口中央。
- **高亮**:ProseMirror 行内装饰 `co-find-match`,当前匹配另加 `co-find-match-current`(颜色同 CodeMirror 查找,同取
  `find-match-colors` 的值,由 `editor-find-widget` 规范钉住:其它匹配警告色 30% + 60% 描边、当前匹配主色 28% + 主色描边;强制颜色下当前匹配 `2px solid Highlight`、其它 `1px dashed CanvasText`)。装饰不改
  文档,不影响序列化 / 自动保存。
- **编辑中**:查找条打开时编辑文档,匹配与计数按编辑后的文档立即重算(每次输入后即时一致,不落后一次输入)。
- **关闭**:Esc(焦点在查找条任意控件上)或关闭按钮 → 清除高亮,焦点回编辑区。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/markdown-find.ts` | ProseMirror 查找插件:`buildFindRegExp` / `findTextMatches`(纯函数)、装饰状态、`setMarkdownFindQuery` / `stepMarkdownFind` / `markdownFindResult` / `revealMarkdownFindMatch` |
| `src/panels/Editor/MilkdownEditor.tsx` | 注册插件、登记查找入口(markdown-find-registry)、查找条状态与渲染 |
| `src/panels/Terminal/TerminalSearchBar.tsx` | 查找条 UI(复用;`formatResult` 传入编辑器计数文案) |
| `src/lib/search-query.ts` | `regexSyntaxError`:非法正则判据与错误信息(查找条提示用) |
| `src/panels/Editor/find-widget-model.ts` | 计数文案 `formatFindCount` 与上限 `FIND_MATCH_LIMIT`(与代码编辑器查找共用) |
| `src/styles/milkdown-font-override.css` | 匹配高亮样式(含强制颜色) |

## Specs

- `markdown-find.spec.tsx`:真实 Crepe —— 纯匹配函数、编辑 / 预览模式 ⌘F、计数与跳转、选项、编辑重算、Esc 焦点与选区;
  带入选区、F3 / ⌘G、历史、非法正则、按 tab 保留
- 能匹配空串的正则(`x*`、`a|`)遇到 emoji 等代理对字符时按码位前进(此前空匹配后停在代理对中间被退回原处，死循环、窗口卡死)。
