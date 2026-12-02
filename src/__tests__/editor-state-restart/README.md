# 编辑器状态跨重启 / 切 tab 保持(VSCode 对齐)

VSCode 把每个打开的编辑器的视图状态(选区、滚动)存进工作区存储,重启后按文件恢复;图片预览(media-preview 的
webview)把缩放比例与偏移存在 webview state,切走再切回、重启后都还原。Markdown 预览在 VSCode 是独立编辑器,随会话恢复。
Continuo 对应:

| 状态 | 切 tab | 跨重启 |
|---|---|---|
| CodeMirror 选区 / 滚动 | 已有(`editor-view-state`) | 本主题:`editor.viewStates[].selection / topLine / topOffset` |
| Milkdown(Markdown 编辑 / 预览)滚动 | 已有 | 本主题:`editor.viewStates[].scrollTop`(内存缓存的原形态) |
| 图片预览缩放与滚动 | 本主题 | 本主题:`editor.viewStates[].image` |
| Markdown 视图模式(全局,编辑 / 源码 / 预览) | 已有(全局) | 本主题:`editor.mode`(只在非默认 source 时写) |

> Markdown 模式在 Continuo 是窗口内全局的一个开关(所有 Markdown tab 共用),因此按窗口段持久化一个值,而不是按文件。

## 磁盘契约(`electron/shared/explorer-persistence-schema.ts` 的 EditorSessionSchema)

```ts
editor?: {
  openFilePaths: string[];
  activePath: string | null;
  mode?: 'edit' | 'source' | 'preview';
  viewStates?: Array<{               // ≤ EDITOR_VIEW_STATES_MAX(256)条,只含打开中的 file tab
    path: string;
    group?: string;                  // 编辑器组 id;多于一个组时按组各一条(见 editor-view-state-groups)
    selection?: { anchor: int ≥ 0; head: int ≥ 0 };
    topLine?: int ≥ 1;
    topOffset?: number ≥ 0;          // 视口顶在 topLine 行里的偏移(px,= scrollTop − 该行行顶);0 不写
    folds?: Array<{ from: int ≥ 0; to: int ≥ 0 }>;  // ≤ 500 条折叠区域(见 editor-view-state-groups)
    scrollTop?: number ≥ 0;
    image?: { scale: 'fit' | 0.1–20; scrollLeft: ≥ 0; scrollTop: ≥ 0 };
  }>;
  encodings?: Array<{ path: string; encoding: TextEncodingId }>;  // 用户选定的编码(见 editor-text-encoding)
}
```

- 两个字段都是 optional:旧快照照常读;无状态 / 默认模式时不写(旧形态不变)。
- 读(`ExplorerSchemaV3`)与写(`ExplorerWritableSnapshotSchema`)共用同一个 EditorSessionSchema;条目 strict、数值有上下限。
- 写端(`collectEditorViewStates`)守同一上限:按组顺序、组内 tab 顺序至多 256 条,数值收进 schema 范围、非有限值丢弃 —— 运行时状态不会让
  `explorer:write` 拒整份快照。

## 行为(`editor-state-restart.spec.tsx`)

### 写快照
- CodeMirror:仍挂着的视图取当前选区、顶部可见行(按高度表)与视口顶在该行里的偏移 `topOffset`(该行已渲染时按 DOM
  实际行顶;视口外的行按估算高度占位,高度表与 DOM 可差 1~2px);已卸载的取本会话缓存;本会话未挂载过的取上次会话留下的
  摘要(不丢);恢复的滚动尚未应用(视图还没有高度)时原样写回快照的首行与偏移
- Milkdown 滚动、图片缩放取缓存;插件打开的 tab 不写(与 openFilePaths 同口径)
- `mode` 非 source 时写;切换模式调度一次持久化写
- 光标 / 滚动 / 缩放本身不调度写(太频繁),只递增「视图状态代际」;切 tab(activeTabId 变)的常规写会带上,关窗 / 退出的
  立即落盘在代际变了时重取快照写入(代际与已落盘的相同 → 不重建快照,保持 clean flush 零开销)

### 恢复
- `hydrateStores` 先回填 `mode`,恢复出的 tab 直接按该模式挂载
- `hydrateEditorTabs` 对读盘成功的 tab 在 `openTab` 前回填视图状态(读盘失败的不留状态;读盘期间用户已自己打开的不覆盖)
- CodeMirror 只在该 tab 本会话首次挂载时用快照:选区收进当前文档范围;滚动还原到保存时的视觉位置 —— scrollTop = 首行行顶
  + `topOffset`(VSCode `codeEditorWidget.restoreViewState` 按 firstPosition 行位置 + firstPositionDeltaTop 还原;由
  `codemirror-mode-anchor` 的 scrollHandler 接手,不走按字符矩形对齐、带 5px 边距的 `scrollIntoView(y: 'start')`)。
  未滚动过的文件(首行第 1 行、无偏移)scrollTop 为 0,不越过内容区 12px 上内边距;旧快照只有首行(无偏移)时该行行顶贴视口顶。
  首行收进新文档范围(外部改短的文件不越界)。
- 还原只设一次 scrollTop(VSCode 恢复时按 firstPositionDeltaTop 算一次,之后没有对齐循环);视口附近的行随后量出实际高度时,
  至多再对齐 4 次(只覆盖首次挂载后头几轮测量),且每次写回前 scrollTop 必须仍等于上次自己写入(读回)的值。以下任一出现即
  **永久停止**,不再对齐:scrollTop 不是自己写入的值(用户滚动、别处直接改 scrollTop —— 包括 scroll 观察器同步读布局时先
  冲刷了排着的对齐请求;本处理的 scroll 观察器优先级最高,先于其它观察器认出)、选区变化、文档修改、带 scrollIntoView 的事务、
  别的滚动目标(⌘↓ / PageDown / 查找 / 转到行 / 大纲 / 转到定义 / 调试停点)。宁可差 1~2px 也不把用户的跳转拉回恢复位置
  (实测 3000 行文件误差 0.1~1.7px)。
- 唯一例外:CodeMirror 自己测量轮次里的锚定补偿(无事务、带行高变化的更新里 scrollTop 变了,早于对应 scroll 事件)不算别人的
  滚动 —— 接受补偿后的值,照常再对齐(仍计入 4 次)。补偿只按高度表平移,而还原后头几帧 DOM 里视口上方的占位还会再变:自动换行
  的长段落(每段一行、数千字符)滚到约 77% 处重启,补偿一出现就停止时稳定后差 3~10px,有时错开到别的段落(报告中约 509px)。
  ⇧⌘T 重开经 `seedPersistedEditorViewState` 走同一路径
- 行顶按 DOM 读时换算成布局像素:编辑器所在面板挂载时有进场动画(`shell/motion/PanelMount`,scale 0.98→1、220ms),
  重启恢复的头几轮测量正落在动画里,屏幕矩形距离要除以纵向缩放(矩形高 / offsetHeight,差不到 1px 视为取整)才与 scrollTop
  同一坐标(VSCode 按布局偏移算、不受变换影响)。不换算时视口顶之上数百像素的行顶差 `(1−s)×距离`,自动换行长段落重启后
  偏 2~23px(约半数),写快照时同理。动画期间 CodeMirror 每帧按新缩放量一轮、高度表与上方占位随之变(实测几百到上千像素),
  这些缩放中(滚动容器矩形高与 offsetHeight 差 ≥ 1px)的再对齐不占上面的 4 次(另设 60 次上限保证终止),否则 4 次在动画
  中途耗尽、末段的变化错开到别的段落;动画结束后照常至多 4 次,停止条件不变
- 同一动画里的「视口顶在哪一行」一律按 scrollTop(× CodeMirror scaleY,扣内容区上内边距;同 CodeMirror getScrollOffset)
  查,不按「滚动容器屏幕矩形顶 − documentTop」:后者含祖先缩放,CodeMirror 把 ±0.5% 内的缩放当 1、高度表仍是布局像素,文件深处
  差 `(1−s)×scrollTop`(几十行)。第 156 轮:6 万行文件滚到约 70% 重启,恢复滚动的 scroll 事件落在动画里,记下的稳定视口顶
  偏上 60~87 行,不滚动直接放大字号即跳过去(见 `editor-word-wrap-viewport`);Markdown 切模式锚点与视图状态快照同一口径
- 跳到未渲染区域后复查光标(`codemirror-reveal-recheck`):带 scrollIntoView 标志的事务(⌘↓ / ⌘↑ / PageDown / 撤销重做 /
  查找面板里的 ⇧⌘L 等;只发 `EditorView.scrollIntoView` 效果的转到行、查找、冲突导航、⌘D 等不经此复查)的光标落在上一次更新的渲染范围之外时,CodeMirror 那轮测量滚完后的下一帧复查主光标矩形是否完整在视口内(留 5px 边距,同
  CodeMirror 默认 yMargin),不在就把 scrollTop 补到最近一边(屏幕距离除以纵向缩放);复查前光标 / 文档已变则不补;渲染范围内的
  移动与打字不复查。原因:CodeMirror 把视口外的行整段估成间隙,高度按估算当时量到的行高记下,行高再变也只在间隙被拆开时重估、
  不到 0.3px 不整表重建;进场动画里 CodeMirror 把 ±0.5% 内的缩放当 1,动画结束后间隙仍按缩小时的行高(每行少约 0.1px)。
  重启恢复到文件深处后 ⌘↓,途中的大间隙在那轮测量里被拆开重估(实测高度表一次多出约 570px),与跳转的 scrollIntoView 落在同一轮,
  末行停在视口下沿之外约 10px(e2e 负载下 Markdown 源码视图约 2.5%~15% 失败;恢复的滚动在 ⌘↓ 之前已停止,不是被拉回)。
  VSCode revealPosition 按精确行高一次滚到位;此处为补一帧(偏差出现时可见一次小幅补滚)。跳转之后、复查之前用户自己滚动
  (滚动容器上的滚轮 / 指针按下,含拖动滚动条 / 触摸)即不补滚,不把用户拉回(第 158 轮前这约两帧内的用户滚动会被补滚覆盖)
- Markdown 切模式锚点(`markdown-mode-position`)不变:仍按该行滚到视口顶
- 之后切走再切回按本会话的状态(`editor-view-state`)

### 图片预览
- 比例与滚动位置按 tab 记(缩放 / 滚动时),切走再切回恢复;各 tab 互不影响;未缩放过的图片不留状态
- 随会话快照跨重启恢复

## 端到端
- `tests/e2e/editor-state-restart.spec.ts`:重启后光标与滚动恢复、Markdown 模式恢复、图片缩放切 tab 保留;
  未滚动的 Markdown(源码模式)重启后 scrollTop 仍为 0、滚到中间(视口顶不在行边界)的文件重启后原首行到视口顶的偏移误差 ≤ 1px;
  重启后 ⌘↓(含 Markdown 源码视图;修复跳转复查前负载下偶发末行落在视口下沿之外)、PageDown、⌘F 回车、⌃G 转到行各跳到目标且光标在视口内,⇧⌘T 重开后 ⌘↓ 生效(不被拉回;
  ⌃G 为守护用例,在 ee80a7ee 上同样通过);重启后 Markdown 源码里点大纲项、从搜索结果打开到行、F12 跨文件转到定义(后两者的
  目标是尚未挂载的恢复 tab)落点行完整在视口内、离恢复位置 > 100px 且 0.6s 后仍在;自动换行的长段落 Markdown 滚到约 77%
  (视口顶在段落中间数百像素处)重启后原首段仍是首可见行、行顶偏移误差 ≤ 2px;4 万行文件滚到约 70% 重启后不滚动直接放大字号,
  视口顶仍是恢复的那一行(修复前约六成失败:恢复滚动的 scroll 事件是否落在进场动画里取决于时序)
