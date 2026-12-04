# useColumnResize(侧栏拖拽 hook)

行为契约:**`useColumnResize` 返回 mousedown handler。按下后注册 document 上 mousemove
/ mouseup,移动时根据 startX/startW 算新宽度(clamp 到 [min,max])调 setCurrent;
拖动期间全局强制 col-resize 光标;松开(或窗口失焦)移除监听与全局光标,恢复 userSelect。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/lib/use-column-resize.ts` | hook + clampWidth/computeNewWidth(纯函数已有 spec) |

## 关键行为

### onMouseDown 回调

- preventDefault()
- 记 startX / startW
- 注册 document mousemove + mouseup、window blur
- 全局强制光标 `forceDragCursor(document, 'col-resize')`(`src/lib/drag-cursor.ts`:注入 `* { cursor: col-resize !important; }`,
  同 VSCode sash.ts;此前只设 body cursor,拖过最小宽度、指针经过活动栏按钮等自带光标的元素时被覆盖成手形 —— 第 244 轮 B4,
  e2e `sidebar-drag-clamp-ui`);body userSelect = 'none'

### mousemove

- 计算新宽度 → setCurrent(可被 clamp 到 [min, max])

### mouseup / 窗口失焦(收不到 mouseup)

- 移除监听
- 移除全局光标,还原 body userSelect

### 多次拖拽

- 每次 mousedown 重新读 getCurrent → 互不影响
