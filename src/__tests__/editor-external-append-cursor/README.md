# 外部追加时光标跟随(editor-external-append-cursor)

行为契约:**光标停在文件末尾时,外部进程往文件末尾追加(写日志),重读后光标跟到新的末尾;别处的光标不动。**

对齐 VSCode:光标选区是 `TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges` 的跟踪范围(`src/vs/editor/common/cursor/oneCursor.ts`),
模型改动后从标记恢复选区(`readSelectionFromMarkers`):恰在边上插入的文本并入选区,空光标再 `collapseToEnd` 折叠到插入之后。

## 行为

- 外部重读按细粒度差异、另一编辑器组改同一文件按其原始修改应用时,**每个**选区各自判断(多光标照 VSCode):
  - 空光标恰在插入点 → 移到插入文本之后(末尾的光标随追加到新末尾);
  - 非空选区边上的插入并入选区(方向不变);
  - 其它位置照常随改动映射(插入点之前的光标不动)。
  - 文件中部插入整行(差异写成「上一行行尾插入 `\n` + 该行」)不算插在上一行行尾的光标 / 选区边上：停在上一行行尾的光标、选到行尾的选区不动(VSCode 重载按行编辑，起点是下一行行首;此前光标被拖进新插入的行)。只认重载、且旧文档在插入点处就是换行的：行中间插入 `\nZ`、套用另一组的原始修改、另一组经内容同步来的修改(Markdown 编辑模式等;行尾回车是真实输入)照常跟随。文件末尾追加照常跟随。
- 不滚动视图(VSCode 从标记恢复选区时不 reveal):视图不在末尾时阅读位置不被拽走。
- 整篇都不同时同样按差异区段映射,选区收在新文档范围内。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/minimal-change.ts` | `selectionGrowingAtEdges`:改动后的选区(边上插入并入 / 空光标折叠到末尾);`documentChanges`:细粒度差异(先按行、再在改动行内细化到字符,限定工作量;见 `editor-groups` README) |
| `src/panels/Editor/CodeEditor.tsx` | 外部 value 同步 / 套用另一组的原始修改时带上该选区 |

## Specs

| File | 覆盖 |
|---|---|
| `external-append-cursor.spec.tsx` | 末尾光标随追加到新末尾;中部光标不动;中部插入整行时上一行行尾的光标 / 选区不动;多光标各自判断;非空选区边上插入并入;不发滚动请求 |
