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
- `imagePreviewEditor.ts`:预览读的是**磁盘**内容(`fileService.readFile`),以 blob URL 交给 `<img>`;文件变化(watcher)后重新加载。
  文本里未保存的修改不出现在预览里。

## 行为

1. 打开 `.svg`(Explorer / 快速打开 / 会话恢复 …)照旧按文本读入(UTF-8,tab 内容是文本、可编辑可保存),编辑区默认显示图片
   预览:名称「a.svg，图片预览」,缩放 / 棋盘格 / 「宽x高 · 大小 · 比例」同位图(`editor-image-preview`)。
2. 预览数据经主进程 `fs:read-image` 读成 `data:image/svg+xml;base64,…`,只放进 `<img src>`:不内联 `<svg>`、不用 iframe / object,
   SVG 里的 `<script>` / 事件属性不执行,`<image href="https://…">` / `<foreignObject>` 不加载外部资源。CSP 不变。
3. **切换**:编辑器标题栏按钮(预览时「以源文本重新打开」,源文本时「以图片预览重新打开」)、tab 右键同名项(只对 svg)、
   命令面板「图片预览: 以源文本重新打开 / 以图片预览重新打开」(`imagePreview.reopenAsText` / `imagePreview.reopenAsPreview`,
   活动 tab 不是 svg / 已是该视图 → 无操作)。同一个 tab 就地切换,内容、未保存修改、撤销都留在 tab 里;切换后焦点进入新视图。
4. **记住**:选择跟着这个 tab(会话内;移到别的组同一个 tab 一起);关闭后重新打开回到预览(VSCode 同)。
5. **脏 / 保存**:源文本里编辑未保存 → 切回预览显示磁盘内容(VSCode 同),tab 仍脏(关闭照常确认);保存后(源文本里保存再切回,
   或预览时 ⌘S)预览按新的磁盘内容重新读图。
6. **外部修改**:svg 走文本 tab 的外部同步(重新读盘 → 内容变化),预览随之重新读图。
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
| `src/stores/editor.store.ts` | `EditorTab.svgAsText` + `setSvgAsText` |
| `src/panels/Editor/editor-image.ts` | `showsImagePreview(tab)`、`contentFingerprint` |
| `src/panels/Editor/EditorPanel.tsx` | 按 `showsImagePreview` 路由到 `ImageViewer`(key 含已保存内容指纹) |
| `src/panels/Editor/EditorHeader.tsx` | 标题栏按钮、tab 右键项 |
| `src/panels/Editor/editor-commands.ts` | `reopenSvgAs` + 两个命令 |
| `src/shell/StatusBar.tsx`、`src/plugins/editor-encoding/*-actions.ts` | 预览时不显示 / 不作用于文本项 |

## Specs

- `svg-preview.spec.tsx`:默认预览、读图 MIME、`<img>` 渲染、切换(按钮 / 右键 / 命令)、记住与关闭重开、脏 / 保存 / 外部修改重新读图、
  状态栏
