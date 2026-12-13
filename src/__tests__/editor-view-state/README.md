# 编辑器视图状态按 tab 保留(VSCode 对齐)

VSCode 每个打开的文件各自保留撤销栈、光标 / 选区与滚动位置:切到别的文件再切回、重命名、切换视图后都接着原样继续。
Continuo 的编辑器按 tab 卸载 / 重挂(EditorPanel 的 key),视图状态由 `editor-view-state-cache` 在卸载时保存、重挂时取回。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/editor-view-state-cache.ts` | 按「编辑器组 + tab id」存 CodeMirror 视图状态 / Markdown 滚动位置 / 切模式锚点(同一文件在两个组各一份,见 `editor-view-state-groups`);LRU 上限 50;重命名迁移、关闭删除、组关闭删除 |
| `src/panels/Editor/CodeEditor.tsx` | 卸载(layout 清理,DOM 尚在)存 `EditorState` + `scrollSnapshot()`;挂载时取回 |
| `src/panels/Editor/MilkdownEditor.tsx` | 滚动时记 scrollTop;编辑器就绪后恢复;切 tab 回来按源码行锚点守住 |
| `src/panels/Editor/markdown-scroll-hold.ts` | 按锚点守住阅读位置(内容尺寸变化再对齐,用户操作 / 外来滚动 / 超时即停;写入前确认 scrollTop 未被别人改) |
| `src/stores/editor.store.ts` | `renamePath` 迁移到新 id;tab 增删改名(chromeVersion 变)后丢弃已不存在 tab 的状态 |

## 行为

### CodeMirror(代码文件、Markdown Source)(`code-editor-view-state.spec.tsx`)

- 切走再切回(同 tab 重挂、内容与上次卸载时一致)→ 撤销历史、光标 / 选区、滚动位置都保留(整份 `EditorState`
  复用,配置整体换成新实例的扩展 —— 语言 / 主题 compartment 与更新监听都属于新实例,旧组件的 onChange 不再被调用)
- 切走期间别的编辑器组改了同一文件 → 缓存着的状态随之按原始修改就地更新(撤销历史 / 光标随之映射,见 `editor-groups`),切回时
  一致、整份复用;切走期间外部修改重载 / 还原 → 就地以细粒度差异套进缓存状态并**进撤销栈**、自成一组(VSCode 后台编辑器的 model
  同样就地 updateModel):切回后 ⌘Z 找回重载前的内容,再 ⌘Z 撤切走前的输入(文件同时开在多个组时只记在一个组,见 `editor-groups`)
- 切走期间内容以无从映射的方式被改了(Markdown 在 Edit 模式里改过再切回 Source、程序化改内容)→ 不复用撤销历史(旧历史对新
  文档无意义);光标 / 选区收进新文档范围,滚动快照按文档位置恢复并自动收进范围
- 补全列表不随视图状态保留(VSCode 编辑器失焦 / 换模型即取消建议):补全列表开着时切走再切回(点 tab / 上一个编辑器 / ⌥⌘←),
  重挂时关掉复用状态里的补全,列表不再弹出、回车照常换行(第 210 轮 B 组 2:此前旧列表重新弹出、回车直接接受)。查找面板的开关与
  查找词 / 替换词按所在编辑器组(组内换 tab 带过去,VSCode 每组一个编辑器控件),见 `editor-find-widget` 的「组内换 tab」
- 重命名 / 移动(tab 换 id)→ 视图状态跟随到新 id(旧视图还挂着时直接按它的当前状态迁移)
- 关闭 tab(含删除文件、切工作区关掉的 tab)→ 丢弃其视图状态(按编辑器组:文件仍开在别的组时只丢本组的,见
  `editor-view-state-groups`);已关闭 tab 的编辑器随后卸载不再存入。用户关闭的文件另按路径
  留存撤销历史,重开且内容未变时恢复(VSCode `files.restoreUndoStack`,见 `editor-reopen-closed` 第 7 条);内容变了 → 全新历史
- 最多保留 50 个 tab 的状态,超出淘汰最久未用的

### Milkdown(Markdown Edit / Preview)(`milkdown-scroll-restore.spec.tsx`)

- 滚动位置按 tab 记下,重挂(切 tab、Edit ↔ Preview)且编辑器就绪后恢复(外部修改重载 / 还原就地套用,不重挂);
  节点视图下一帧才撑开高度时再补一次;恢复期间(到补齐为止)的滚动是中间值,不记进缓存
- 切 tab 回来(同模式重挂)另按卸载时记下的源码行锚点(顶部可见行 + 视口顶在该行之下的像素 `topOffset`)守住阅读位置
  (`markdown-scroll-hold.spec.ts`):本地图片经 IPC 异步读入,恢复那一刻尚无高度,像素 scrollTop 会落到后面的节。像素恢复后
  按锚点对齐一次,之后内容尺寸变化(图片加载完)时再对齐,直到用户操作(滚轮 / 指针按下 / 按键 / 触摸)、外来滚动(不是恢复值 /
  自己写的值且偏离锚点:打开并定位 / 大纲跳转等;浏览器滚动锚定仍在锚点上不算)或 3 秒超时即停 —— 不把用户拉回。每次对齐写入前
  先查 scrollTop 是否仍是恢复值 / 上次写入值(程序写入的 scroll 事件晚于同帧 ResizeObserver 回调,含 observe 后的首次回调),
  不是即按上条判断。重挂时该 tab 有待兑现的打开并定位(在文件中查找结果、`other.md#标题`、插件按行打开、后退 / 前进)→ 不守住,
  定位优先(VSCode 预览打开时以定位行为初始行;第 143 轮:此前恢复与定位同帧,首次回调按旧锚点拉回)。偏差 ≤ 1px 不写
  (纯文字文档仍精确停在原像素)。VSCode Markdown 预览同样按源码行恢复、等图片加载完再对齐(`preview-src/index.ts`
  doAfterImagesLoaded)。刻意差异:跨重启仍只按像素 scrollTop 恢复(会话快照不存锚点);Continuo 不等全部图片,按尺寸变化逐次对齐
- 就绪时把 `view.focus()` 登记为可编辑区的聚焦方式:点 tab / dock tab、重启恢复聚焦不把恢复的视口拉回光标处
  (见 `focus-keeps-scroll`)
- 各 tab 互不影响;重命名后跟随新 id
- 撤销历史在 ProseMirror 插件 state 里,跨 Crepe 实例重建不复用(不保证;Edit ↔ Source 互切后各自从新历史开始,
  但 Source 侧内容未变时仍恢复其 CodeMirror 历史)
- 编辑器就绪时登记聚焦句柄(见 `editor-focus-on-open`)

### Markdown 切换模式(源码 / 编辑 / 预览)

- 从另一模式切来时按源码行交接位置与光标(锚点优先于本模式自己缓存的滚动);同模式重挂(切 tab 回来)
  仍按上面各自的状态恢复。见 `markdown-mode-position`

## 端到端

- `tests/e2e/codemirror-state-keep.spec.ts`:改 a.ts → 切 b.ts → 切回 a.ts,内容保留且 ⌘Z 仍能撤销、光标位置保留
- `tests/e2e/markdown-edit-scroll-restore.spec.ts`:编辑 / 预览模式切 tab 再切回保持滚动;每节一张本地图片时切回后图片加载完仍在原来那一节
