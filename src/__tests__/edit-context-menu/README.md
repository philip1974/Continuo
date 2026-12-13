# 可编辑元素原生右键菜单

只靠鼠标的用户也要能在代码编辑器(CodeMirror)、Markdown 编辑器(Milkdown)、设置搜索框、Git URL 输入框等可编辑元素里复制粘贴(对齐 VSCode / Electron 常见做法)。

- main 在每个 BrowserWindow(主窗与 dockview popout 子窗,`browser-window-created` 统一挂)的 webContents 上监听 `context-menu`,按 `params` 生成原生菜单:
  - 可编辑元素(`isEditable`):「撤销 / 重做 / ─ / 剪切 / 复制 / 粘贴 / ─ / 全选」(VSCode 输入框右键菜单 `textInputActions.ts`
    `createTextInputActions` 同顺序;文案复用应用菜单 `menu.edit.undo / redo`,与同菜单的剪切 / 全选一样取应用编辑菜单的词:中文「撤销 / 重做」,VSCode 中文包输入框菜单为「撤消 / 恢复」,英 / 韩一致),用 Electron role 菜单项,
    可用性分别取 `editFlags.canUndo / canRedo / canCut / canCopy / canPaste / canSelectAll`(不可用的项置灰,不隐藏);全都不可用则不弹。
    **撤销 / 重做(及其后的分隔线)只给原生输入框 / 多行文本框**(Chromium `params.formControlType` 为 `input-*` / `text-area`;VSCode 同样只对
    `HTMLInputElement / HTMLTextAreaElement` 加这两项):Markdown 编辑模式的 Milkdown 正文(contenteditable)与其中的代码块(CodeMirror)
    各有自己的撤销栈,Chromium 原生撤销与之不一致(回车后置灰 / 键盘打开时可用但无效 / 重做总置灰)→ 这些编辑器的普通编辑菜单为
    「剪切 / 复制 / 粘贴 / ─ / 全选」(撤销走应用菜单「编辑 → 撤销」或 ⌘Z,由编辑器自己的撤销栈执行)。
    **刻意差异**:VSCode 的这六项恒可用,Continuo 按 Chromium 给的 editFlags 置灰(键盘打开时读不到撤销栈,撤销 / 重做按可编辑恒可用)。
  - 非可编辑但有选中文本(`selectionText` 非空且 `canCopy`):只给「复制」。
  - 其余(非可编辑、无选区):不弹菜单。
- 文案按当前界面语言(en / zh / ko,`getMainT`)在每次右键时取,切换语言后立即生效。
- 渲染层自定义菜单区域(Explorer 行的 Radix ContextMenu、终端自定义菜单)在 `contextmenu` DOM 事件上 `preventDefault()` —— 已在 Electron 45.3.3 实测:被 preventDefault 的 `contextmenu` 不再触发 webContents `context-menu`,因此不会出现双菜单。约定:**渲染层要接管右键的区域必须对 `contextmenu` 调 `preventDefault()`;需要原生编辑菜单的地方不处理该事件**。
- **代码编辑器(CodeMirror:代码文件 / Markdown 源码模式 / 冲突对比两侧 / 搜索编辑器结果)里右键** → VSCode 编辑器右键菜单(`MenuId.EditorContext`,无语言服务时)的分组与顺序:
  「更改所有匹配项 ⌘F2 / 格式化文档 ⇧⌥F / ─ / 剪切 / 复制 / 粘贴 / ─ / 命令面板…」(三语照抄 VSCode `changeAll.label` / `formatDocument.label` / `commandPalette`;省略号按本产品统一写单字符「…」,VSCode 写三个句点)。
  - 「格式化文档」只在有格式化程序的文档上出现(JSON;VSCode 的该项 precondition 含 `hasDocumentFormattingProvider`,纯文本不出现)。
  - TS / JS 文件(有语言服务,见 `src/__tests__/editor-go-to-definition/`)→ 最前另有「转到定义 F12 / ─」(VSCode 同),菜单项作用于右键处的单词。
  - 只读编辑器(冲突对比的磁盘侧、搜索编辑器结果)→「复制 / ─ / 命令面板…」:VSCode 的剪切 / 粘贴(`clipboard.ts`,`when: writable`)与
    更改所有匹配项(`CompatChangeAll` precondition 含 writable)在只读编辑器里不出现;格式化文档同理。
  - 光标(所有装了该菜单的编辑器,VSCode `contextmenu.ts` `_onContextMenu` 同):右键处不在任何选区内 → 光标移到右键处;在某个选区内 → 保留选区。
    mac Chromium 会在 `contextmenu` 事件之后把右键处的单词选中(VSCode 注释「on macOS it selects the word under the pointer」),
    CodeMirror 随后读 DOM 选区时(selectionchange / 下一帧测量,userEvent `select` / `select.pointer` 的单一选区事务)被换回右键时定下的选区
    (右键后 300ms 内的第一笔;第 243 轮:此前右键 `export` 选中整个单词)。
    **刻意差异**:VSCode 菜单是自绘的(对 `contextmenu` preventDefault),Continuo 用原生菜单,不能阻止 Chromium 选词,只能事后换回。
  - 剪切(可写编辑器)/ 复制恒可用,不按 Chromium 的 `canCut` / `canCopy` 置灰:空选区时作用于光标所在行(VSCode
    `editor.emptySelectionClipboard` 默认开,编辑器右键的剪切 / 复制恒可用;CodeMirror copy / cut 处理同,见 `src/__tests__/editor-clipboard/`)。
    Windows / Linux 右键不选词、mac ⇧F10 无选区时 Chromium 报不可剪切 / 复制,一律按「是否代码编辑器」而非「是否有选区」决定
    (第 307 轮 B 组:此前空选区 ⇧F10 置灰、同一位置右键可用)。其它可编辑元素(输入框、Milkdown 正文与代码块)空选区无可复制内容,照旧按 editFlags。
  - VSCode 编辑器右键菜单没有「全选」→ 代码编辑器里不给(其它可编辑元素照旧)。
  - Markdown 编辑模式里的代码块(Milkdown 内嵌 CodeMirror)不装这份菜单(见下),右键仍是 Chromium 默认行为。
  - 编辑器项 = 菜单命令:点击经 `sendMenuCommand` 交给该窗口的主窗执行(popout 子窗 → 打开它的主窗,作用于该子窗的编辑器);
    键位显示同应用菜单(renderer 推送的生效键位,改键 / 解绑跟随)。「更改所有匹配项」(`editor.action.changeAll`,⌘F2 / Ctrl+F2)
    是新增命令,与「选择所有匹配项」(⇧⌘L)同一实现(VSCode CompatChangeAll)。
  - 判定方式:CodeMirror 的 `contextmenu` 观察者在所在文档(主窗 / popout 子窗)的 `<html>` 上打标记(`code` / `code-format` / `code-definition` / `code-readonly`),main 处理
    `context-menu` 时在触发右键的 frame 里读出并清除(DOM 事件先于原生菜单请求);下一次任意右键开始时清掉未被取走的标记,
    不串到之后在输入框上的右键。读不到 → 按普通可编辑元素。
- Markdown 编辑 / 预览模式(Milkdown)保持普通编辑菜单:更改所有匹配项(多光标)、格式化文档不适用,VSCode 也没有所见即所得的 Markdown 编辑器可对照。
- 拼写建议(`dictionarySuggestions`)不做。

## 键盘打开(⇧F10 / 菜单键)

对齐 VSCode `editor.action.showContextMenu`(⇧F10;编辑器里菜单键同,`contextmenu.ts` 在光标 `getScrolledVisiblePosition` 的左下角弹)。
Windows / Linux 的 Chromium 把 ⇧F10 / 菜单键变成 `contextmenu`,上面的原生菜单照常弹出,不重复处理;**mac 的 Chromium 不这样做**,所以:

- renderer(`src/shell/edit-context-menu-key.ts`,DockShell 挂载;只在 mac)在主窗与各 popout 子窗文档的 keydown **捕获阶段**接住
  ⇧F10(无其它修饰键)/ 菜单键:焦点在可编辑文本控件上时截住默认行为,经 IPC `window:show-edit-context-menu` 请求 main 弹菜单
  (`keyboard-menu-renderer.spec.ts`)。组件自己 stopPropagation 不影响(设置项输入框)。终端(xterm 的 textarea)不管 —— 终端有自己的菜单。
  焦点在「正在录制按键」的元素里(`data-recording-keys`,`RECORDING_KEYS_ATTR`;快捷键页录制中的搜索框)→ 让行,⇧F10 / 菜单键交给录制
  (第 256 轮:此前录制中按 ⇧F10 既录成查询又弹编辑菜单)。录键弹窗(KeybindingCaptureModal)的录制区与按钮都不是可编辑控件,本来就不弹。
  - 代码编辑器(CodeMirror):位置 = 主选区 head 的左下角;装了代码编辑器右键菜单的(`codeEditorContextMenuMarker`)带菜单种类
    (`code` / `code-format` / `code-definition` / `code-readonly`,同右键),其它 CodeMirror(Milkdown 里的代码块)按普通可编辑元素。只有焦点在编辑区
    (`contentDOM`)时算代码编辑器;查找框 / 替换框等 CodeMirror 面板里的原生输入框按下面的输入框处理(VSCode
    `editor.action.showContextMenu` 只在 `textInputFocus` 时生效,查找框里 ⇧F10 弹输入框自己的菜单;第 236 轮:此前弹代码编辑器菜单,与右键不一致)。
  - 输入框 / 多行文本框:没有可取的光标坐标 → 控件左下角;只读 / 禁用 → 不可编辑(同 Chromium 右键:只给「复制」)。
  - contenteditable(Milkdown):选区末端矩形的左下角,取不到 → 元素左下角。
  - 光标滚出视口时先把它滚进来再取坐标(VSCode `contextmenu.ts`:键盘打开时 `revealPosition` 后再取光标位置):CodeMirror 发
    `scrollIntoView` 事务、等它的测量 / 滚动帧过后取主选区 head 的坐标;contenteditable 逐层滚动可滚动的祖先,让选区末端进入可视区。
    菜单不弹在窗口顶 / 底边上。
- main(`popupEditContextMenuAt`,`keyboard-menu-main.spec.ts`):按 renderer 给的「可编辑 / 有选区 / 是否原生输入框(`textField`)」换算成右键时的 editFlags
  与 formControlType(可编辑:可撤销 / 重做 / 粘贴 / 全选,有选区才可剪切 / 复制 —— 代码编辑器除外,剪切 / 复制恒可用,同右键;撤销 / 重做只在原生输入框出现,同右键),用同一个 `buildEditContextMenuTemplate` 生成菜单,弹在发起方窗口(带 `popoutName` →
  它打开的那个子窗)的光标处(CSS 像素 × 窗口缩放)。坐标非法 / 多余字段拒收;子窗已关 → 不弹。

**差异(刻意)**:输入框的菜单位置是控件左下角而非光标处(DOM 不给输入框光标坐标;VSCode 的输入框没有 ⇧F10)。

## 端到端

- `tests/e2e/edit-context-menu.spec.ts`:代码编辑器右键(TS / JSON)、右键单词不选词(光标移到右键处)/ 右键在选区内保留选区、
  冲突对比两侧右键(你的版本 = 代码编辑器菜单,磁盘侧 = 复制 / 命令面板)、搜索编辑器结果右键(复制 / 命令面板)、命令面板输入框右键(撤销 / 重做 + 剪切 / 复制 / 粘贴 / 全选)、
  Markdown 编辑模式正文与代码块右键(没有撤销 / 重做)、Explorer 行右键不出原生菜单。
- `tests/e2e/keyboard-context-menu.spec.ts`(mac):代码编辑器里 ⇧F10 → 弹出一次编辑器菜单(带编辑器项),位置在光标左下角、弹在主窗;
  空选区 ⇧F10 → 剪切 / 复制可用,执行「复制」(该窗口 `webContents.copy()`,即 role copy)得光标所在整行(带换行);
  命令面板输入框里 ⇧F10 → 普通编辑菜单(含撤销 / 重做);代码编辑器查找框里 ⇧F10 → 同一份输入框菜单;Markdown 编辑模式正文里 ⇧F10 → 普通编辑菜单但没有撤销 / 重做;光标滚出视口时 ⇧F10 → 光标先滚回视口,菜单在光标左下角。同 `edit-context-menu.spec.ts`,在 main 里把 `Menu.prototype.popup` 换成记录器(不真正弹出)。
- `tests/e2e/keybindings-record-search.spec.ts`(mac):快捷键页录制中 ⇧F10 → 录成查询 `"shift+f10"`、不弹菜单;录键弹窗里 ⇧F10 → 录成组合、不弹菜单;
  不录制时搜索框 ⇧F10 照常弹(同样用 `Menu.prototype.popup` 计数桩)。
