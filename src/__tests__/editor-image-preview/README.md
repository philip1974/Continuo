# 编辑器图片预览与 Markdown 相对路径图片(对齐 VSCode media-preview / markdown 预览)

行为契约:**打开 png / jpg / jpeg / jpe / gif / webp / ico / bmp / avif 文件时,编辑区显示只读图片预览,不再读成文本报
「文件是二进制或非 UTF-8」;Markdown 编辑 / 预览模式里 `![alt](./q.png)` 这类相对路径图片按文档所在目录解析并显示,
源文本不被改写。** 图片数据只经主进程受控通道读取(不放开 `file:`),CSP 不变。

## VSCode 参照

- 内置扩展 media-preview 的 `imagePreview.previewEditor`(selector `*.{jpg,jpe,jpeg,png,bmp,gif,ico,webp,avif}`):只读,
  图片居中、大于编辑区时按比例缩小适应(不放大小图),透明像素下衬棋盘格;状态栏显示尺寸(`宽x高`)与文件大小;
  文件在磁盘上变化后重新加载;加载失败显示「加载图片时出错」。1.97 起 selector 含 `svg`:svg 是文本文件,默认显示图片预览、可切换到
  源文本,见 `svg-preview`(本主题的「图片 tab」指位图)。
- imagePreview 缩放(media/imagePreview.js):初始「适应」(状态栏「整个图像」);单击放大、缩小修饰键单击缩小(macOS ⌥、其它平台 ⌃,
  workbench `imageViewer.ts` mousedown `zoomOutOnClick = isMacintosh ? e.altKey : e.ctrlKey`),按档位
  10% 20% … 90% 100% 150% 200% 300% 500% 700% 1000% 1500% 2000%(上下限 10% / 2000%);滚轮缩放修饰键 macOS 为 ⌥、其它平台
  为 ⌃,触控板捏合(ctrlKey wheel)各平台都缩放,⌘ 滚轮不缩放(workbench `imageViewer.ts` `isMacintosh ? e.altKey : e.ctrlKey`),
  按 ×(1 ∓ 0.075) 连续缩放,`deltaY === 0`(纯横向滚动)不缩放;视图 `user-select: none`(`imageViewer.css`);光标 zoom-in(按住缩小修饰键为 zoom-out,同上按平台);放大后像素化显示(VSCode 阈值 300%,Continuo 按需求超过 100% 即像素化),
  超出视图可滚动。
- markdown-language-features 预览:相对图片按文档目录解析(`asWebviewUri`),只能加载 `localResourceRoots` 内的文件 ——
  工作区目录;**文档不属于工作区时加上文档所在目录**(`getLocalResourceRoots`);
  严格安全级别 CSP `img-src 'self' https: data:` —— 允许 https 远程图片,不允许 http。
- Milkdown commonmark 自带 `insertImageInputRule`:键入 `![alt](src "title")` 即转图片节点。

## 行为

### 图片文件(只读视图)

- 打开路径(Explorer / Quick Open / 链接 / 会话恢复 / 外部同步)按扩展名路由:图片不经 `fs:read-file` 文本读取,tab
  内容只是磁盘 `stat` 指纹(`mtimeMs:size:ino`),用于外部修改检测;编辑区渲染只读 `ImageViewer`。
- 图片数据经 `fs:read-image`(主进程 `readImage`)读取为 data URL:扩展名必须是上述格式(否则 FS_DENIED),
  单 fd 有界读,超过 50 MiB → FS_FILE_TOO_LARGE,视图显示「图片过大」提示而不读入。
- 图片居中,`max-width/max-height: 100%` + `object-fit: contain` 缩放适应;图片背后棋盘格(语义 token 色,亮暗主题都可辨);
  右下角显示「宽 × 高 · 文件大小」(VSCode 在状态栏;Continuo 状态栏对图片 tab 不显示行 / 词 / 字符统计)。
- **缩放**(`image-zoom.spec.tsx`):初始适应;单击视图放大一档、⌥单击(macOS)/ ⌃单击(Windows / Linux;Alt 单击照常放大)缩小一档(从「适应」起按适应时的实际显示比例算;
  第 184 轮前全平台按 ⌥);
  焦点不在视图里时第一下点击只激活(聚焦视图)不缩放(VSCode imagePreview:mousedown 时 `consumeClick = !isActive`);
  ⌥(macOS)/ ⌃(Windows / Linux)滚轮与捏合(Chromium 以 ctrlKey wheel 上报)连续缩放,⌘ 滚轮与不带修饰键的滚轮照常滚动;
  带缩放修饰键的纯横向滚动(`deltaY` 为 0)只拦默认动作、不缩放(同 VSCode);视图与右下角信息不可选中(`select-none`,
  ⌘A / 双击不选中文字);缩放以指针(键盘为视图中心)下的
  图片点为中心;焦点在视图上时 `+` / `=` 放大、`-` 缩小、`0` 回适应(均不带修饰键;⌘0 / Ctrl+0 不处理、不拦默认动作,照常走全局
  「聚焦侧栏」—— VSCode 图片预览不绑 ⌘0,第 232 轮前 ⌘0 会同时回适应并跳到资源管理器)。比例超过 100% `image-rendering: pixelated`;
  放大后图片只给较长一边设 `原始长度 × 比例`、另一边按宽高比自动推出(VSCode `imageViewer.ts` `getLargerDimension` /
  `_getBaseSize`:固有尺寸被取整,极细 SVG 如 `width="2000" height="0.4"` 的短边报成 0,按两边相乘会缩成 0 高;适应时的实际比例
  也按较长一边算,细竖条 `naturalWidth` 为 0 时单击 / `+` / 滚轮照常缩放;右下角尺寸仍照 VSCode 显示取整后的 `2000x0`),容器滚动(居中用 `margin:auto`,左 / 上侧也能滚到)。光标 zoom-in,按住缩小修饰键(macOS ⌥、其它 ⌃)时 zoom-out。
  修饰键的按下 / 松开 / 窗口失焦跟**视图所在的窗口**(VSCode 监听 webview 自己的 window):编辑器组移到 popout 子窗后
  子窗里按住缩小修饰键同样换缩小镜、主窗按键不影响;弹出 / 收回只移 DOM 不重挂,随编辑器 root 重绑(`rebindEditorRoots`,
  见 `editor-popout-root/`)换到新窗口,换窗口时复位为 zoom-in。指针在视图上移动时也按该事件的修饰键更新光标
  (VSCode `updateZoomOutCursor` 挂 mousemove)。
  加载中 / 出错 / 图片过大等提示在视图中居中(同 `EditorEngineErrorBoundary`)。
  右下角追加当前比例:「…· 150%」,适应时为「整个图像」(en `Whole Image`,ko `전체 이미지`)。
- 不可编辑、不变脏、不参与自动保存;⌘S 对图片 tab 是 no-op(不写盘、不报错)。
- 外部修改:外部同步对图片 tab 只做 `stat`,指纹变化 → reloadEpoch 递增 → 视图**原地**重新读图(第 165 轮,此前按 key 重挂:
  获焦的视图被卸载、焦点掉到 body、键盘缩放失效,并闪「加载中」)。照 VSCode `imagePreviewEditor._reloadImage` /
  `ImageViewer.setSource`:新图先在离屏 Image 里解码再替换 src(不闪「加载中」),比例 / 滚动 / 焦点保留;读取失败保留旧图
  (文件可能正写到一半);解码失败显示「加载图片时出错」(视图仍在、焦点不动)。svg 保存 / 脏时外部修改同(`svg-preview`)。
  删除 → 与干净文本 tab 同一出口(保留 tab、标记「(已删除)」)。
  **经符号链接打开**(`link.png -> assets/real.png`;第 314 轮 B):`fs:stat` 在 leaf 为符号链接时同 `fs:read-file` 带回 `realPath`
  (同一套 `resolveSymlinkTarget`),`readEditorFile` 交给 tab(`tab.realPath`),外部同步按链接与目标两侧匹配 —— 目标被覆盖即刷新
  (新尺寸)、目标被删即标记已删除(此前位图只 stat 不带 realPath,watcher 报的是目标目录项,匹配不到)。工作区外的图片 tab 不经
  `fs:watch-file`,仍只靠获焦 / 再次可见的 stat 比对(stat 跟随链接,见 `external-sync-outside-workspace`)。
- **改名 / 移动改变查看器类型**(位图 ↔ 非位图;第 165 轮,此前 tab 内容不变、只按新路径换视图:图片改成 `.txt` 把指纹当可编辑文本,
  脏文本 tab 改成 `.png` 显示加载出错、⌘S 当图片 no-op 改动存不了)。VSCode 改名后按新资源重新解析编辑器,脏的文本模型不被替换:
  - tab 记 `contentKind`(内容类别与新路径不符时才有;读盘 / 保存 / 显示 / 搜索 / 大纲都按 `holdsImageFingerprint`)。
  - 干净 tab → 按新路径重新读盘(`useExternalFileSync` 订阅 moved,不经保存回声判断),读成功换成新类别的内容并清除标记:图片
    改 `.txt` 且内容是文本 → 文本编辑器;文本改 `.png` → 图片视图。读不成(位图改 `.txt` 而内容是二进制)→ 不把指纹当文本,
    视图显示按文本读失败的原因(二进制:「文件是二进制或非 UTF-8 编码，无法在文本编辑器中打开」,同 VSCode 二进制占位;第 166 轮,
    此前仍按图片读,主进程按扩展名拒绝,只显示「无法加载图片:拒绝访问」);之后外部改成文本 → 视图按文本重读,换成文本编辑器。
    视图不对非图片扩展名调用 `fs:read-image`。
  - 脏的文本 tab 改成位图扩展名 → 留在文本编辑器;保存(含保存前磁盘比对)按文本读写。保存后仍是文本编辑器(同 VSCode:编辑器
    不随保存重新解析;外部修改 / 还原也按文本读);关闭后重开按路径打开图片视图。
  - 另存为换了扩展名同理(见 `editor-save-as`)。
- 可访问性:视图根可聚焦(tabIndex=0,F6 / 点 tab / 打开后焦点落点),名称「<文件名>，图片预览」
  (en `<name>, Image Preview`,ko `<name>, 이미지 미리 보기`)。

### Markdown 图片(Milkdown 编辑 / 预览)

- 行内 image 节点经自定义 nodeView 渲染(不启用 Crepe ImageBlock,不改变序列化):`src` 原样留在文档里,保存后仍是 `./q.png`。
- 解析规则(`resolveMarkdownImageSource`):
  - 相对 / 绝对本地路径 → 按 md 所在目录解析(同链接解析 `resolveLink`,含 `%20` 解码、`?查询串` 丢弃(`q.png?v=1` → `q.png`)、`..` 折叠、UNC 限制),
    再经 `fs:read-image` 且 `workspaceOnly` + `documentPath`(当前 md 路径):主进程的**允许根** = 发送窗口的工作区根,
    加上 —— 仅当 `documentPath` 是**本窗口经 `fs:read-file` 读取过的 Markdown 文档**(main 按窗口记账,
    `window-editor-documents.service`,窗口关闭清空、每窗口上限 256)—— 该文档所在目录(含子目录)。renderer 自报、本窗口没打开过
    的文档不加根(`outside-doc-image.spec.ts`)。先字面判定、再 realpath 图片与根复判(符号链接逃逸拒绝);都不在 / 无任何根 →
    FS_DENIED。非图片扩展名不请求。
  - `/` 开头:当前 md 在工作区内 → 相对工作区文件夹(`/img/q.png` → `<工作区>/img/q.png`);不在工作区内 / 没打开文件夹 → 磁盘绝对路径
   (VSCode markdown 预览 `toResourceUri` 同;链接点击的规则见 `markdown-link-resolve`)。
  - `https:` → 原样加载(CSP `img-src https:` 现状,与 VSCode 默认一致);`data:image/*` → 原样。
  - `http:` / `file:` / 其它协议 → 不加载。
- 加载失败或不加载 → 渲染 alt 文字占位(虚线框,`role=img` 名称「图片无法显示：<alt>」),不出现破图图标。
- **本地图片在磁盘上变化 → 刷新**(第 296 轮,此前只在 nodeView 创建时读一次,切 tab / 切模式重挂才更新;VSCode markdown 预览
  `#updateImageWatchers` 为每个本地图片 src 建文件监视,变化即 `refresh`):复用图片 tab / 外部文件同步的同一事件源 ——
  `fs:dir-changed`(图片直接所在目录且文件名命中 / 无文件名集合;或所在目录被改名 / 移动只报目录名)与本地 watch-restored
  (子树),不另装 watcher(`markdown-image-watch.ts`)。去抖 100ms 后重读:成功 → 新图解码后替换(不闪空);读不到(删除等)→
  alt 占位;再建 → 恢复。编辑 / 预览模式同一 nodeView。同一文档里同一图片多处引用共用一条记录(一次读取、一次去抖,在途期间的变化
  合并为尾随一次),避免大量图片时 IPC 风暴;最后一个引用销毁即取消订阅。刻意差异:VSCode 只监视 change,删除后预览仍显示旧图;
  Continuo 删除即占位。监视范围与外部同步相同(工作区根 watcher、Explorer 展开目录、工作区外可见文档的父目录)。
  图片经符号链接到达(`link.png -> assets/q.png`)时,`fs:read-image` 带回 realpath(`realPath`,换成工作区根的写法),事件同时按
  链接路径与真实路径匹配(watcher 上报的是被实际修改的目录项;同外部同步对 symlink tab 按 `realPath` 匹配);读不到时保留上次的
  真实路径。之前(第 297 轮 A1 复审):替换 `assets/q.png` 为 4×4,预览 5 秒后仍是 1×1。
- 编辑模式键入完整图片语法 `![alt](path)`(可带 `"title"`)→ 即转成行内 image 节点(`insertImageInputRule`),同上显示;
  序列化回原样 `![alt](path)`,不再保存成转义文本 `!\[alt]\(path)`。
- 图片行内显示(浏览器默认 / VSCode Markdown 预览同):同一段里的多张图片(徽章行)排在同一行,正文里的行内图标不把句子截断;
  独占一段的图片照常显示,宽度不超过正文(`max-width: 100%`)。
- 选中图片(点击 / 键盘选中节点)→ 图片(或 alt 占位)画 2px 主色外框,无被图片挡住的底色(同 Crepe 选中图片);
  高对比主题用 contrastActiveBorder,外框画在外侧(`outline-offset: 2px`)。

## Modules

| File | Role |
|---|---|
| `electron/shared/image-preview.ts` | 可预览扩展名 → MIME、`MAX_IMAGE_PREVIEW_BYTES` |
| `electron/main/ipc/fs/read-image.ts` | `readImage(path, allowedRoots?)`:格式 / 允许根(字面 + realpath)/ 大小校验 → data URL(realpath 与请求路径不同时带 `realPath`) |
| `electron/main/ipc/fs.ipc.ts` | 注册 `fs:read-image`(workspaceOnly 时允许根 = 发送窗口工作区根 + 本窗口打开过的文档目录);`fs:read-file` 登记读过的 Markdown 文档 |
| `electron/main/services/window-editor-documents.service.ts` | 每窗口打开过的 Markdown 文档登记(上限、关窗清空) |
| `electron/preload/index.ts` | `coApi.fs.readImage(path, opts?)` |
| `src/panels/Editor/editor-image.ts` | `readEditorFile`(图片 → stat 指纹)、`holdsImageFingerprint`(内容是指纹?按 `contentKind` / 路径)、`formatBinarySize` |
| `src/panels/Editor/ImageViewer.tsx` | 只读图片视图(`reloadKey` 变化原地重新读图) |
| `src/panels/Editor/markdown-image-view.ts` | `resolveMarkdownImageSource` + Milkdown image nodeView |
| `src/panels/Editor/markdown-image-watch.ts` | Markdown 本地图片共享读取 + 外部变更重读(`watchMarkdownImage`) |
| `src/panels/Editor/EditorPanel.tsx` / `editor-file-actions.ts` / `useExternalFileSync.ts` / `editor-file-deps.ts` | 路由、⌘S no-op、外部同步 |

## Specs

- `read-image.spec.ts`:主进程读图(格式、上限、工作区与符号链接逃逸、经符号链接读取带 `realPath`)
- `open-image.spec.tsx`:打开 / 视图 / 保存 no-op / 超限提示 / 外部修改重载(含经符号链接打开:realPath 记到 tab,目标目录变更重载、目标被删标记已删除)
- `markdown-image.spec.tsx`:解析规则 + 真实 Crepe 渲染与序列化不变 + 键入图片语法转图片 + 外部变更刷新(多处引用一次读取 / 删除占位再建恢复 / 目录改名 / 符号链接按目标匹配 / 卸载取消订阅)
- `outside-doc-image.spec.ts`:工作区外文档的同目录图片(main 记账、伪造 documentPath / 他窗 / 关窗 / 符号链接逃逸)
- `image-zoom.spec.tsx`:图片预览缩放
- `markdown-image-style.spec.ts`:行内显示 / 选中外框的样式声明(含高对比);真实计算样式与位置见 `tests/e2e/editor-image-preview.spec.ts`

- 读取失败停在错误页时(边界审计第 135 轮):再次打开该文件、或它所在目录有涉及它的变更事件 → 重试读取(权限修好、瞬时失败恢复时指纹不变,没有别的重载信号)。
  - 目录事件触发的重试有 300ms 尾随防抖(文件持续读不出时连续事件只读一次);再次打开的重试是立即的(第 136 轮复审)。
