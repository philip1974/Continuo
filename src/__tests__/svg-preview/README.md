# SVG 图片预览(与源文本切换)

行为契约:**打开 `.svg` 默认显示图片预览(缩放、棋盘格、尺寸信息同位图预览);标题栏按钮 / tab 右键 / 命令面板可「以源文本
重新打开」与「以图片预览重新打开」,在同一个 tab 里就地切换。预览只经 `<img>` 显示 data URL —— SVG 里的脚本不执行、外部资源
不加载,CSP 不放宽。** Markdown 里引用的 svg 照旧不显示(不受影响)。

## VSCode 参照

- 1.97 起内置 media-preview 的 `imagePreview.previewEditor` selector 为 `*.{jpg,jpe,jpeg,png,bmp,gif,ico,webp,avif,svg}`
  (priority builtin);现为 workbench 内置 `src/vs/workbench/contrib/mediaPreview/common/mediaPreview.ts`
  `IMAGE_PREVIEW_FILE_PATTERN` 同一模式 —— **svg 默认按图片预览打开**(旧注释「VSCode 把 svg 当文本」已过时)。
- `mediaPreviewActions.ts`:`imagePreview.reopenAsText`「Reopen as Source Text」(when:活动编辑器是图片预览且扩展名 `.svg`)与
  `imagePreview.reopenAsPreview`「Reopen as Image Preview」(when:活动编辑器是文本编辑器且扩展名 `.svg`),都在编辑器标题栏
  navigation 组、`f1: true`(命令面板,分类「Image Preview」),实现为 `reopenActiveEditorWith`(默认编辑器 / 图片预览)。
- `reopenActiveEditorWith`(`src/vs/workbench/browser/parts/editor/editorCommands.ts`):原位替换编辑器;文本文件脏时不弹保存
  (脏状态在文本模型里,跟编辑器无关)。不改 `workbench.editorAssociations`:只作用于这个编辑器,关闭后重新打开回到默认(预览)。
- `imagePreviewEditor.ts`:预览读的是**磁盘**内容(`fileService.readFile`),以 blob URL 交给 `<img>`;`createWatcher(input.resource)` +
  `onDidFilesChange` 命中即 `_reloadImage`(与文本模型脏不脏无关)。文本里未保存的修改不出现在预览里。
- 命令的 `precondition`(`svgImagePreviewActive` = `activeEditor == imagePreview` 且 `.svg`;`svgTextEditorActive` = `activeEditor ==
  textFileEditor` 且 `.svg`):Action2 `f1: true` 的命令在命令面板里只在 precondition 成立时列出。
- `reopenActiveEditorWith` 只替换**当前组**的编辑器;`splitEditor`(`editorCommands.ts`)→ `group.copyEditor(activeEditor, newGroup)`:
  新组复制同一种编辑器(源文本拆出来还是源文本、预览拆出来还是预览);移动编辑器带着它的编辑器类型。

## 行为

1. 打开 `.svg`(Explorer / 快速打开 / 会话恢复 …)照旧按文本读入(UTF-8,tab 内容是文本、可编辑可保存),编辑区默认显示图片
   预览:名称「a.svg，图片预览」,缩放 / 棋盘格 / 「宽x高 · 大小 · 比例」同位图(`editor-image-preview`)。
2. 预览数据经主进程 `fs:read-image` 读成 `data:image/svg+xml;base64,…`,只放进 `<img src>`:不内联 `<svg>`、不用 iframe / object,
   SVG 里的 `<script>` / 事件属性不执行,`<image href="https://…">` / `<foreignObject>` 不加载外部资源。CSP 不变。
3. **切换**:编辑器标题栏按钮(预览时「以源文本重新打开」,源文本时「以图片预览重新打开」)、tab 右键同名项(只对 svg)、
   命令面板「图片预览: 以源文本重新打开 / 以图片预览重新打开」(`imagePreview.reopenAsText` / `imagePreview.reopenAsPreview`:
   命令面板只在触发窗口编辑器组的活动 tab 是 svg 且正显示另一种视图时列出(`CommandSpec.precondition`,第七十八轮审计);其它情况
   执行 → 无操作)。同一个 tab 就地切换,内容、未保存修改、撤销都留在 tab 里;切换后焦点进入新视图。
4. **记住**:选择按「组 + tab」记(会话内;第七十八轮审计,此前记在 tab 上、拆分后一组切换所有组一起切):标题栏按钮 / tab 右键 /
   命令只改本组;拆分出的组继承原组当前视图;tab 移到别的组 / 合并组(关闭组时 tab 移到相邻组)带上视图,目标组已有该文件则用
   目标组的;改名 / 移动文件随之;组里关闭它即清除,重新打开回到预览(VSCode 同)。
5. **脏 / 保存**:源文本里编辑未保存 → 切回预览显示磁盘内容(VSCode 同),tab 仍脏(关闭照常确认);保存后(源文本里保存再切回,
   或预览时 ⌘S)预览按新的磁盘内容重新读图。重新读图原地换图、视图不重挂(第 165 轮,此前预览中 ⌘S 后获焦的视图被卸载、
   焦点掉到 body、键盘缩放失效,见 `editor-image-preview`「外部修改」)。
6. **外部修改**:svg 走文本 tab 的外部同步(重新读盘 → 内容变化),预览随之重新读图。有未保存修改时文本不重载(保留修改),
   但监视器报了这个文件的变化 → 预览照样重新读图(`EditorTab.imageEpoch`;第七十八轮审计,此前要等保存)。
7. 预览时状态栏不显示行列 / 缩进 / 编码等文本项,「更改文件编码 / 缩进」命令无操作;源文本时同普通文本文件。
8. Markdown 编辑 / 预览里的 `![](./a.svg)` 照旧不加载(`editor-image-preview` 的解析规则不变);Explorer 图标仍是 SVG 图标。

## 刻意差异

- 一个 tab 两种视图(VSCode 是替换成另一个编辑器);因此预览时 tab 照样显示未保存圆点,预览时 ⌘S 保存文本内容。
- 「以…重新打开」的选择不随会话快照跨重启保留(只在会话内)。
- 无法按 UTF-8 解码的 svg 照文本文件报错(VSCode 预览不读文本)。

## Modules

| File | Role |
|---|---|
| `electron/shared/image-preview.ts` | `isSvgPath` / `previewImageMimeOf`(位图 + svg) |
| `electron/main/ipc/fs/read-image.ts` | svg → `image/svg+xml` data URL |
| `src/stores/editor.store.ts` | `svgTextTabs`(组 → 按源文本显示的 svg)+ `isSvgShownAsText` / `setSvgAsText`;`EditorTab.imageEpoch` + `noteImageChanged` |
| `src/panels/Editor/editor-image.ts` | `showsImagePreview(tab, svgAsText)`、`contentFingerprint` |
| `src/panels/Editor/EditorPanel.tsx` | 按 `showsImagePreview` 路由到 `ImageViewer`(reloadKey 含已保存内容指纹、imageEpoch;key 只含 tab id) |
| `src/panels/Editor/useExternalFileSync.ts` | 脏 svg 的磁盘变化 → `noteImageChanged` |
| `src/plugins/registries/CommandRegistry.ts`、`src/plugins/command-palette/CommandPalette.tsx` | `CommandSpec.precondition` / `isCommandAvailable`:命令面板只列可用命令 |
| `src/panels/Editor/EditorHeader.tsx` | 标题栏按钮、tab 右键项 |
| `src/panels/Editor/editor-commands.ts` | `reopenSvgAs` + 两个命令 |
| `src/shell/StatusBar.tsx`、`src/plugins/editor-encoding/*-actions.ts` | 预览时不显示 / 不作用于文本项 |

## Specs

- `svg-preview.spec.tsx`:默认预览、读图 MIME、`<img>` 渲染、切换(按钮 / 右键 / 命令)、记住与关闭重开、按组记(拆分继承 / 各组
  各自切换 / 移动与合并带上 / 改名 / 关闭清除)、命令 precondition、脏 / 保存 / 外部修改(含有未保存修改时)重新读图、状态栏
- `src/__tests__/command-palette/CommandPalette.spec.tsx`:precondition 不成立 / 抛错的命令不列出
- e2e `tests/e2e/svg-preview.spec.ts`:拆分两组各自切换、脏 svg 外部修改后预览刷新、命令面板只在对应视图列出命令
