# 从资源管理器拖到编辑器 / 终端(explorer-drag-out)

对齐 VSCode:把资源管理器树里的文件拖到编辑器组 → 在该组打开;拖到终端 → 插入路径。树内拖动移动文件、Finder 等 OS 文件
拖入树 / 终端 / 窗口、dock tab 拖动都不受影响。

## 参考:VSCode 的做法

- `explorerViewer.onDragStart` → `fillEditorsDragData`(`src/vs/workbench/browser/dnd.ts`):`text/plain` 写全部路径(换行分隔);
  `ResourceURLs` 只写**文件**(不含文件夹);另写 `CodeFiles`(全部路径,含文件夹)供跨窗口。
- `editorDropTarget.ts`:拖动经过编辑器组显示放置高亮;内容区边缘 10% 以内 → 按该方向拆分出新组,其余 → 放进该组。
  放下走 `ResourcesDropHandler.handleDrop`:`openEditors(..., { pinned: true })` 打开到目标组(拆分时是新组),然后聚焦该组。
  `editorGroupView.openEditors`:第一个编辑器激活,其余不激活、排在它后面。
- 文件夹:`ResourceURLs` 不含文件夹;`CodeFiles` 里的文件夹按 `allowWorkspaceOpen` 处理 —— 拖入单个文件夹 = 在新窗口打开该文件夹
  (`handleWorkspaceDrop`),不会作为编辑器打开。
- 终端(`terminalInstance.ts` `TerminalInstanceDragAndDropController.onDrop`):读 `ResourceURLs` / `CodeFiles` / OS 文件,取**第一个**路径,
  按 shell 转义后插入,不回车。

## 行为

1. **拖动数据**(dragstart,`@/lib/explorer-drag`):被拖的项 = 按下的行在选中集里 → 整个选中集,否则只有它(同树内拖动;拖动开始不改选中,见 `explorer-dropzone/`「拖动状态」)。写入
   - `application/x-continuo-paths`:`[{ path, isDirectory }]` JSON(应用内接收端优先读它);
   - `text/uri-list`:每项的 `file://` URL(CRLF 分隔;空格 / `#` 等编码,Windows 盘符 `file:///C:/…`,UNC `file://server/share`);
   - `text/plain`:绝对路径,换行分隔。
   不写 `Files`:各处 OS 文件拖放(Finder)的判断不变,树拖出不会被当成 OS 文件(窗口不会把它当文件夹切换工作区)。
   **拖动预览**(第 198 轮;VSCode `explorerViewer.getDragLabel` + `applyDragImage` / `.monaco-drag-image`):单项显示其名称,多项显示数量;
   选中色圆角标签(`bg-accent-fill` / `text-on-accent-fill`、`outline-focus-ring` 内描边、最宽 120px 省略),临时放进拖动源所在文档
   (popout 子窗画在子窗)的 body,`setDragImage(el, -10, -10)` 后下一轮任务移除;库拒绝拖动时不设预览。
2. **拖到编辑器组**:dock 组当前显示的是编辑器组面板时,拖动经过 dock tab 栏、组内 tab 栏或内容区 → dockview 放置高亮(`--md-primary`
   语义色);放下 →
   - 中央 / dock tab 栏:在该组打开;内容区左 / 右 / 上 / 下边缘(dockview 的边缘区)→ 在那一侧拆出新编辑器组并在其中打开(popout / 浮动组
     不能分栏时作为同组另一面板,同 ⌘\);
   - 组内自己的 tab 栏(在 dock 面板内容顶部):tab 栏自己高亮整条(`bg-drop` = `--md-drop-background`,同 dock / 终端落点;第 239 轮前为
     `bg-accent/20` + accent 内描边,HC 下与 dock 落点不一致;HC 另由 `data-tab-bar-drop` 画 2px dashed contrastActiveBorder 内嵌轮廓)并接收,放进该组,
     不当作内容区顶部边缘拆分(VSCode:拖到 tab 栏放进该组);经过它时 dockview 的内容区高亮撤掉;
   - tab 栏按**落点**放(第 163 轮;VSCode `multiEditorTabsControl` onDrop → `openEditors` 带 `index`):落在某个 tab 的左半 = 它前面,
     右半 = 它后面,tab 栏空白处 / 编辑器操作区 = 末尾;落点处画一条 2px 竖线(`bg-fg`,VSCode `tab.dragAndDropBorder` 缺省为活动 tab
     前景色)。新文件插入落点,已在该组的移到落点(原来就在落点前 → 落点左移一位,同组内拖 tab);多个文件按顺序排在落点,第一个激活。
     落进固定区(落点 < 固定 tab 数)→ 随之固定(VSCode `EditorGroupModel.openEditor`:index 在固定区内即固定);已固定的移出固定区 →
     取消固定(同 `moveTab`)。例:打开 README、a、b,把 c 拖到 README 左半 → `[c, README, a, b]`;再把 b 拖到 c 左半 → b 移到最前;
   - 以**常驻**方式打开(已是该组预览 tab 的转常驻;已在别的组打开的也在目标组打开);多选按顺序全部打开,第一个成为活动编辑器并获焦;
     获焦意图在打开开始那一刻(放下 / 多选 Enter,读盘之前)记下 —— 读盘期间用户把焦点移到别处的输入框 → 打开后不抢回
     (VSCode `doOpenEditor` 在 await 之前取 activeElement);
   - 文件夹跳过(只拖文件夹 → 什么都不做);打不开的文件照常提示(同资源管理器单击打开)。
   组里显示的是保存冲突比较 tab(盖在编辑器组上)时按同一 dock 组里的编辑器组接收:中央在该组打开、边缘拆分(VSCode 差异编辑器在该
   编辑器组里,拖进去 = 在该组打开;第 266 轮 B 组 3,修前不接收,差异视图把路径插进「你的版本」)。差异 tab 被拖出来单独成一个
   dock 组(组里没有编辑器组)时同样接收:在差异 tab 处新建编辑器组打开 —— 中央 = 同一 dock 组里的新 tab(差异 tab 留在组里)、
   边缘 = 在那一侧;新组以差异 tab 的来源组为源组(已不在 → 活动编辑器组;建不了组 → 放进源组)。VSCode 差异编辑器总在某个编辑器组里,
   拖进去 = 在该组新增 tab(第 267 轮 A1,修前不接收,拖进去没有任何反应;`editorDropTargetOfDockGroup`)。
   组里显示的是终端 / 设置 / 插件面板时不接收;整个 dock 外缘不接收。dockview 自己的 tab / 组拖动不走这里;OS 文件拖放走同一放置区
   与 tab 栏落点(放下的处理见 `os-file-drop`)。
   编辑器组在 popout 子窗时同样可放(dockview 的放置监听随组进子窗)。
3. **拖到终端**:插入 shell 转义后的绝对路径(含文件夹),多个以空格分隔、末尾一个空格,不回车,终端获焦 —— 与 Finder 拖入同一套转义
   (按会话 shell family)、上限与提示(见 `terminal-drag-drop`);读自定义 MIME,不经 `getPathForFile`。popout 子窗里的终端同样(既有
   ownerDocument 捕获阶段监听)。只有该点最上层的元素属于终端时才由终端接收:编辑器组浮动盖在终端上时,落在浮动组上 = 拖到
   编辑器组(行为 2),不插进下面的终端(VSCode `TerminalInstanceDragAndDropController` 挂在终端容器上;见 `terminal-drag-drop` S20)。
4. 树内拖动移动、Finder 拖入树 / 终端、dock tab 拖动行为不变。
5. **拖到编辑器内容区不改当前文档**(VSCode:拖到编辑器 = 打开;`editor.dropIntoEditor` 要按住 ⇧ 才插入):
   - 代码文件、Markdown 源码视图(CodeMirror)、保存冲突比较的两侧、Markdown 编辑视图(ProseMirror,含其中的代码块)都拦下按 `text/plain` 插入路径的默认行为,
     事件照常冒泡 → dockview 打开 / 按边缘拆分(行为 2);
   - **按住 ⇧ 放到文本上** → 插入,不打开、不拆分(dockview 不显示放置高亮):Markdown 插入相对文档目录的链接,图片为图片引用
     (源码:`[text](../src/a.ts) ![alt text](img/logo.png)`,同 VSCode `createUriListSnippet`;编辑视图:链接文字为文件名、图片 alt 为空);
     其它文件插入相对工作区根的路径(工作区外 → 绝对路径),多个以空格分隔(VSCode `RelativePathProvider` / `PathProvider`);文件夹不插入;
   - **按住 ⇧ 放到非文本区**(图片预览 / Markdown 预览 / 行号栏 / 空组;第 164 轮)→ 在**该组**打开(不拆分;文件夹不打开):dockview
     遇 ⇧ 一律不接收(`content.js` `canDisplayOverlay`),由编辑器面板 `onDrop`(`openExplorerShiftDrop`)接住,popout 子窗同样;
     修前什么都不打开;组内可编辑的文本输入框(查找 / 替换框、搜索编辑器输入框、Crepe 浮层输入框;可写的 textarea / 文本类
     input,只读 / 禁用的不算)同样是文本:不打开,由浏览器按 `text/plain` 默认插入(第 165 轮);
   - Finder 拖入编辑器的既有行为不变(Markdown 里的图片见 `markdown-image-paste`);
   - 放下后编辑器随即销毁(放下即打开别的文件导致重挂、拖动中关 tab / 切模式):Markdown 编辑视图拖放指示线的延迟隐藏不抛未处理异常。

## 与 VSCode 的差异

- 只拖文件夹到编辑器:VSCode 在新窗口打开该文件夹(拖入多个文件夹在临时工作区里是加入工作区);Continuo 什么都不做。
  文件与文件夹混拖:VSCode 因单个文件夹触发开窗而不打开文件;Continuo 只打开其中的文件。
- 拖到终端:VSCode 只插入第一个路径;Continuo 全部插入(与 Finder 多文件拖入终端一致)。
- 拆分的边缘区用 dockview 的落点判定(VSCode 编辑器拖放是 10% 边缘);没有 `workbench.editor.splitOnDragAndDrop` 设置 / 修饰键开关。
- 拖到整个 dock 外缘(没有组)不接收。
- tab 栏落点:已在该组的文件移到落点时,原位置在落点前按「落点左移一位」放(同 VSCode 组内拖 tab 的 `targetEditorIndex--`);VSCode 资源 / 树拖放
  路径不减,`moveEditor` 先移除再插入,结果落在指示线后一位。非固定 tab 移到固定区边界(紧接最后一个固定 tab 之后)不固定(VSCode
  `moveEditor` `toIndex <= sticky` 会固定;沿用 `moveTab` 既有规则)。整条 tab 栏仍铺放置底色(VSCode 只画落点两侧 tab 的边线)。

## 规范文件

- `drag-data.spec.ts`:拖动数据写入 / 读取 / 判定、file URL、树的 dragstart。
- `editor-drop.spec.ts`:编辑器组的接收判定(含 Finder 文件,见 `os-file-drop`)、落点 → 拆分方向、放下后的打开(常驻、多选、第一个激活、
  文件夹跳过、拆分)、tab 栏落点(插入 / 移动 / 多文件 / 固定区 / 拆分时不用)、⇧ 放到非文本区由编辑器面板在该组打开(`openExplorerShiftDrop`)。
  e2e `tests/e2e/explorer-drag-out.spec.ts`「⇧ 拖到非活动组的图片预览上」。
- `open-focus-intent.spec.ts`:依次打开多个文件时获焦意图在打开开始那一刻记下(读盘期间焦点被移走 → 不抢回)。
- `tab-bar-drop.spec.tsx`:拖到组内 tab 栏的高亮与打开、按落点插入 / 移动、落点竖线、Finder 文件放到 tab 上。
- `terminal-drop.spec.tsx`:拖到终端插入转义路径。
- `editor-content-drop.spec.tsx`:拖到编辑器内容区不插入(代码 / Markdown 源码 / 编辑视图)、⇧ 放下插入、dockview 遇 ⇧ 不接收、⇧ 放到可编辑的 input / textarea 算文本(只读 / 禁用 / 复选框不算)、放下后随即销毁编辑器不抛错。
- e2e:`tests/e2e/explorer-drag-out.spec.ts`(真实应用里树 → 编辑器打开、→ 编辑器边缘拆分、→ tab 左 / 右半按落点插入与移动、→ 终端插入;拖到 md / ts 内容区中央与边缘
  不改当前文档;⇧ 放下插入链接;编辑器组浮在终端上 → 在浮动组打开、不插进终端)。
