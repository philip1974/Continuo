# 打开文件后焦点进编辑器(VSCode 对齐)

VSCode:Quick Open(⌘P)回车打开文件、Explorer 新建文件 / 双击文件 / 键盘 Enter 打开文件后,焦点在该文件的编辑器里,可以直接打字。
Explorer 普通单击打开已有文件时焦点留在树里(单击预览),不在此列。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/editor-focus-registry.ts` | 引擎按 tab 登记聚焦句柄;`captureEditorFocusIntent()` 在用户操作那一刻记焦点意图,`intent.focus()` / `intent.shouldFocus()` 兑现;`requestEditorFocus` = 当场捕获并请求;`focusMountedEditor` = 只聚焦当时已挂载的那个视图 |
| `src/panels/Editor/CodeEditor.tsx` / `MilkdownEditor.tsx` | 视图就绪时登记(Milkdown 在 Crepe 异步创建完成时) |
| `src/plugins/quick-open/QuickOpenModal.tsx` | 同步关弹窗(还焦点)后捕获意图,打开成功后 `intent.focus()` |
| `src/panels/Explorer/FolderTree.tsx` / `FileRow.tsx` | 新建文件(提交时)、双击文件(click.detail ≥ 2)、键盘 Enter 时捕获意图,打开成功后 `intent.focus()` |
| `src/panels/Editor/markdown-link-follow.ts` | 点链接时捕获意图,打开成功后 `intent.focus()`,`#片段` 定位同用该意图 |
| `src/plugins/co-app.ts` | `openFileInEditor`(带行号的打开)在打开的 await 之前捕获意图(或用调用方传入的 `focusIntent`),定位时按 `shouldFocus` 决定是否聚焦 |
| `src/notifications/notify-open-failed.ts` | `openFileOrNotify` 返回是否打开成功 |

## 行为

### 请求的兑现(`editor-focus-registry.spec.ts`)

- 视图已就绪 → **下一帧**聚焦:Quick Open 关闭时 Modal 把焦点还给打开前的元素、旧编辑器随 key 变化卸载,都发生在
  同一次提交里,聚焦须晚于它们(否则焦点最终掉到 body)
- 视图尚未挂载(读盘、引擎 chunk 加载、Milkdown 异步创建)→ 该 tab 的视图登记时(下一帧)聚焦一次;兑现后
  之后的重挂载不再抢焦点;请求 5s 后作废
- 只兑现给被请求的 tab;新请求取代旧请求;已注销的视图不被聚焦
- 兑现前请求的 tab 被关掉(视图随之卸载)→ 请求作废:之后重新打开同一文件(资源管理器单击预览)不被旧请求抢焦点;tab 仍开着、
  只是视图换了一个(Markdown 切换模式重挂载)→ 照常聚焦新视图(第 132 轮)
- `focusMountedEditor`(确认框关闭后交还焦点):该 tab 此刻已有挂载的视图才请求,下一帧聚焦;请求跟着 tab 走 —— 兑现前视图
  换一个而 tab 仍开着(同一提交里「仍然切换」到编辑模式:旧 CodeEditor 随后注销、Milkdown 异步登记)→ 新视图兑现;tab 随确认
  被关掉 → 作废(同上一条)。没有已挂载的视图(确认后活动 tab 换成了别的、新视图还没登记)→ 不请求,**也不作废**已有的待兑现
  请求(关闭流程已为新的活动 tab 请求过;第 133 轮:此前把它作废,焦点停在组面板根)
- 等待视图挂载期间焦点被用户移走(VSCode `EditorPanes.shouldRestoreFocus`,
  `src/vs/workbench/browser/parts/editor/editorPanes.ts`):请求时记下焦点元素,视图登记时焦点已在**别处的可输入元素**
  (input / textarea / contenteditable,如双击文件后编辑器还没挂上就按 ⇧⌘F 进了搜索框)且不在本编辑器组内 → 不再抢回。
  其余情况照常聚焦:请求时无焦点、焦点丢到 body、仍是请求时的元素、移到的不是可输入元素(按钮 / 树行)、移到本编辑器组内
  - 与 VSCode 的差异:请求时焦点在对话框里、该元素已随对话框关闭脱离文档 → 照常聚焦(命令面板关闭时 Modal 把焦点还给
    打开前的输入框 —— 焦点是程序还回去的,不是用户移走的);请求时的元素不在对话框里而随后卸载(点链接所在的旧编辑器随
    tab 切换卸载)→ 照常判断(焦点丢到 body → 聚焦;用户移到别处的输入框 → 不抢);可输入元素含 contenteditable
    (CodeMirror / Milkdown 编辑区,对应 VSCode 的 textarea / EditContext)
  - 目标编辑器组在 popout 子窗:请求时记主窗的焦点元素,打开时子窗被拉到前台、子窗里原先的焦点元素(如终端输入区)成为
    活动元素 → 不算用户移走,照常聚焦;目标组在主窗而用户期间切到另一个子窗的输入框 → 不抢
  - 视图已就绪(下一帧聚焦)同样判断:主线程繁忙时这一帧里也可能先处理了用户的按键

### 焦点意图在用户操作那一刻记(`editor-focus-registry.spec.ts`、`open-at-line-focus.spec.ts`)

VSCode `EditorPanes.doOpenEditor` 在 `await this.doSetInput(...)` 之前 `getActiveElement()`。所有「打开后聚焦」的入口
(资源管理器双击 / Enter / 新建文件、Quick Open、Markdown 链接、带行号的打开)都在操作那一刻 `captureEditorFocusIntent()`,
读盘 / 引擎 chunk 加载之后兑现:

- 读盘期间焦点被用户移到别处的输入框(⇧⌘F 搜索框)→ 打开后不抢回;没动 → 照常聚焦
- 带行号的打开(搜索结果双击 / Enter、搜索编辑器、⌘P `文件:行`、转到定义、Markdown `#L` 链接):定位时按意图判断 ——
  焦点被移走 → 只滚动 / 设选区不聚焦(CodeMirror `scrollToLine(..., { focus: false })`;Milkdown 定位那一刻再判断);
  `preserveFocus`(搜索结果单击 / Space、调试停下)仍一律不聚焦
- Quick Open:先同步关弹窗(Modal 把焦点还给打开前的元素,如终端)再记意图,同 VSCode Quick Input 先 hide 再 openEditor

### Quick Open(`quick-open-focus.spec.tsx`)

- 回车 / 点击打开 → 弹窗关闭,随后焦点进该文件的编辑器(从终端打开 Quick Open 时同样)
- 读盘期间焦点被移到别处的输入框 → 不抢回
- 打开失败(弹 toast)→ 不请求聚焦

### Explorer 新建文件(`explorer-tree/folder-tree-create.spec.tsx`)

- 新建文件成功 → 编辑器打开后焦点进编辑器(树里的新行仍是树的焦点 / 选中项,只是 DOM 焦点不在树上)
- 新建文件夹 → DOM 焦点落在新文件夹行(不变)
- 普通单击打开已有文件 → 不请求聚焦编辑器
- 双击文件 → 打开成功后焦点进编辑器;打开失败不请求聚焦

### Explorer 键盘 Enter(`explorer-tree/folder-tree-keyboard.spec.tsx`)

- 焦点在文件行按 Enter → 打开成功后焦点进编辑器(VSCode Windows/Linux 键位 `explorer.openAndPassFocus`);
  打开失败不请求聚焦;读盘期间焦点被移到别处的输入框 → 不抢回

### 点 Markdown 文件链接(`markdown-link-focus.spec.ts`)

VSCode 编辑器内 ⌘ / Ctrl+点击链接经 `openDocumentLink` 打开,焦点进目标编辑器。编辑 / 预览 / 源码三种模式共用
`followMarkdownFileLink`(`src/panels/Editor/markdown-link-follow.ts`):

- 打开成功(不带 `#片段`、带片段但找不到标题、非 UTF-8 选定编码后打开)→ 焦点进新编辑器;带片段且定位成功时 reveal 同样聚焦
- 焦点意图在点链接那一刻(读盘之前)记,打开与 `#片段` 定位共用
- 打开失败(弹提示)/ 目标是文件夹(资源管理器中显示)/ 指向当前文档本身且不带片段 → 不请求聚焦

## 端到端

- `tests/e2e/quick-open-focus-editor.spec.ts`:Quick Open 打开文件后直接键入,文字进入编辑器
- `tests/e2e/focus-after-close.spec.ts`:Explorer 双击文件后直接键入,文字进入编辑器
- `tests/e2e/search-panel-placement.spec.ts`:编辑器视图挂载被人为拖慢时,双击文件后立即 ⇧⌘F,搜索框获焦后不被编辑器抢回;
  读盘被拖慢时资源管理器双击 / ⌘P 回车后立即 ⇧⌘F、引擎 chunk 被拖慢时 ⌘P `b.ts:1` / 双击搜索结果后立即 ⇧⌘F,
  打开与定位完成后焦点仍在搜索框
- `tests/e2e/explorer-keyboard-create-rename.spec.ts`:Explorer 键盘 Enter 打开后直接键入进编辑器;重命名 Enter 后焦点在新项;新建 Esc 后焦点回树

- 同一文件连续两次带位置打开(搜索结果连点两条;第 139 轮):两次读盘乱序返回时,被更晚请求超越的那次不再定位,光标停在后点的那一行。
  - 第 140 轮复审:更晚的那次打开失败时不压制先前的定位(只被「更晚发起且已打开成功」的请求超越)。
  - 第 141 轮复审:两次之间穿插了别的文件的带位置打开,也不让先点的那次迟到后覆盖后点的(按路径各记序号、只增不减)。
- `markdown-link-superseded-keeps-focus.spec.ts`、`quick-open-superseded-keeps-focus.spec.tsx`(边界审计第 231 轮):Markdown 链接 / Quick Open
  打开读盘期间被更晚的用户选择超越(只在后台加入)→ 焦点意图取消(EditorFocusIntent.cancel,经 OpenFileOptions.onSuperseded),不把焦点
  拉进此刻的活动编辑器;资源管理器 Enter 打开同理。
- `explorer-new-file-superseded-keeps-focus.spec.tsx`、`open-at-line-superseded-no-late-reveal.spec.ts`(边界审计第 232 轮):资源管理器新建文件
  后的打开被超越 → 不聚焦;带位置打开被超越、之后又有用户选择(如用户自己切回该 tab)→ 不再按旧请求跳行 / 聚焦(超越它的打开失败、
  之后无别的选择时仍定位)。
- `open-at-line-superseded-markdown-no-late-reveal.spec.ts`(边界审计第 233 轮):Markdown(Milkdown)定位同代码编辑器分支 —— 等视图就绪期间
  被超越后又有用户选择 → 定位那一刻复核(MarkdownRevealTarget.stillWanted),不按旧请求跳行。
