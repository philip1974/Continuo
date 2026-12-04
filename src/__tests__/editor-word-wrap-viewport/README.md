# editor-word-wrap-viewport

行为契约:**改变折行布局(⌥Z / 设置 `editor.wordWrap` 切换自动换行、改字体 / 字号 / 行高)前后,视口顶部那一视觉行保持在顶部**
(VSCode `viewModelImpl.ts` 的 `_captureStableViewport` / `StableViewport.recoverViewportStart`)。代码编辑器与 Markdown 源码模式同一路径。

## 行为

- 变化前记下视口顶部所在视觉行开头的文档位置,以及顶部相对该视觉行行顶的偏移(VSCode `startLineDelta`);滚动在最顶
  (scrollTop 0)时不记、不恢复(VSCode 同)。
- 变化后把包含该位置的视觉行放回顶部再加同样的偏移:关换行时该逻辑行的行顶对齐顶部;开换行 / 换行时改字体,包含原顶部
  位置的那一视觉行在顶部。
- 之前:CodeMirror 的滚动锚点是顶部整条逻辑行的行顶 + 像素偏移,顶部落在长折行中间时关换行,该行变矮而偏移不变,视口跳到
  下面二十多行(30 短行 + 约 6000 字符的第 31 行 + 120 短行:scrollTop 928 不变,顶部变成第 52 行)。
- 换行切换当场按当前布局记;字体 / 字号 / 行高经 CSS 生效,到编辑器响应时 DOM 已按新字体排版,用最近一次滚动后记下的顶部
  (随编辑映射)。恢复经 scrollIntoView 效果 + scrollHandler,在新布局量完、视口稳定后执行,只认领自己发出的滚动目标;
  目标被文档修改映射后退回普通的 `y: 'start'`。
- 变化时该 tab 没挂载(同组切到了别的文件):卸载时的视图状态除像素滚动快照外另记视口顶部视觉行开头的位置 + 偏移,以及
  当时的折行布局(换行开关 / 字体 / 字号 / 行高);切回时布局不同 → 按记下的视觉行恢复(VSCode `saveViewState` 的
  `firstPosition` + `firstPositionDeltaTop`),布局相同 → 照旧像素快照。之前:长行中间切走、关换行、切回,顶部从第 31 行
  变成第 54 行(第 155 轮)。窗口 / 编辑区宽度不算布局参数(同上文「窗口宽度变化重折行」的刻意差异)。跨重启摘要与
  Markdown 切模式锚点不经此路径。
- 搜索编辑器的结果区同样:切换换行、改字体 / 字号 / 行高前后顶部视觉行不动。
- 保存冲突比较同样(切换换行;第 266 轮 B 组,修前并排跳到文末、内联跳到文首):按「你的版本」记下视口顶部,两侧重配后恢复。
  并排时两侧编辑器随内容撑高、自身 scrollDOM 不滚动,在外层 `.cm-mergeView` 里一起滚动 → 视口顶按「外层滚动容器顶 −
  documentTop」算,恢复时滚动外层。
- 视口顶的文档高度按 scrollTop(× CodeMirror scaleY,扣内容区上内边距)算,行块内的视觉行按同一行块内的字符坐标差二分找开头
  (不用 posAtCoords:它先按「屏幕 y − documentTop」查行块)。祖先 CSS 缩放(当时的面板进场动画 scale 0.98→1;2026-12-03 起进场只淡入,换算对一般缩放保留)时屏幕距离与高度表
  差 `(1−s)×scrollTop`:第 156 轮,重启恢复到 6 万行文件约 70% 处,恢复滚动的 scroll 事件落在动画里,记下的顶部偏上 60~87 行,
  不滚动直接放大字号视口就跳上去。
- 超长折行(2 万字符以上):CodeMirror 只渲染视口附近约 1 万字符,行内其余部分换成按字符比例估计高度的占位块(LineGap,
  `LG.MarginWrap`),占位里的位置只有占位块边沿的坐标。记下时只在已渲染片段里二分、视觉行行顶取实际坐标(占位块之后的视觉行
  不在「行顶 + 整数个行高」的格上,片段起点相对 `.cm-line` 行顶);恢复时更新阶段不能读坐标,先按「行顶 + 行内字符比例 ×
  行高」估计滚到目标附近(与 CodeMirror 给占位定高同一估计,目标随之渲染出来),测量阶段再按实际坐标对齐;仍没渲染则保持估计。
  视觉行行顶按两字符矩形中线之差算(不按整数个行高取整:长段折行累积的亚像素差可达几个像素)。之前(第 157 轮):第 31 行
  4–10 万字符,视口顶在行内 15% / 50% / 85% 改字号 14 → 20,偏移 −6933 / +4865 / −11693px(恢复先跳到行顶,目标落进占位,
  按占位块坐标算行内偏移);视口顶离行首 1 万字符以内正常。VSCode 按模型行位置计算、不依赖 DOM;此处仍以 DOM 坐标为准,
  只在占位处退回估计。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/codemirror-stable-viewport.ts` | 记下 / 恢复视口顶部(移植 VSCode StableViewport)、滚动后记录、scrollHandler;`reconfigureKeepingViewport` / `restoreTrackedViewport` |
| `src/panels/Editor/CodeEditor.tsx` | 切换换行时随重配派发恢复效果;字体 / 字号 / 行高变化时用记录的顶部恢复;挂载时按布局键选恢复方式 |
| `src/panels/Editor/editor-view-state-cache.ts` | 视图状态另记视觉行位置与布局键(`noteCodeEditorLayout`),`restoredCodeEditorScroll` 按布局选恢复效果 |
| `src/panels/SearchEditor/SearchEditor.tsx` | 结果区挂 stableViewport,换行 / 字体变化同 CodeEditor |
| `src/panels/Editor/ConflictDiffPanel.tsx` | 冲突比较两侧挂 stableViewport,切换换行时按「你的版本」记下 / 恢复 |

## Specs

| File | 覆盖 |
|---|---|
| `stable-viewport.spec.ts` | 最顶不记;长折行中间记视觉行开头 + 偏移;祖先缩放中按 scrollTop 查视口顶所在行、视觉行开头不受缩放影响;不折行记行首;关换行按行顶 + 偏移恢复(不是保持 scrollTop);开换行先按行内字符比例估计、再按新坐标的视觉行恢复;超长折行占位(LineGap 模型):占位后片段里记视觉行开头 + 相对实际行顶的偏移、恢复先估计滚到目标附近再按坐标对齐;scrollHandler 只认领自己发出的目标;卸载快照记视觉行位置与布局,切回时布局同 → 像素快照、不同 → 稳定视口认领、无记录 → 像素快照;外层 `.cm-mergeView` 滚动时按外层记下 / 恢复 |
| `tests/e2e/editor-word-wrap-viewport.spec.ts` | 真实渲染:长行中间关换行后第 31 行仍在顶部;再开换行仍是第 31 行;换行时改字号,原顶部文字所在视觉行仍在顶部;长行中间切到别的文件、关换行再切回,第 31 行仍在顶部;布局不变时切走切回 scrollTop 不变 |
| `tests/e2e/editor-word-wrap-viewport-long-line.spec.ts` | 真实渲染:8 万字符折行长行(普通文字 / emoji + tab + 右到左混排)视口顶在行内 15% / 50% / 85%,字号 14 → 20 后原顶部视觉行仍在顶部(偏移不超过一行) |
