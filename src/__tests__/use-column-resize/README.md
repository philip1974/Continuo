# useColumnResize(侧栏拖拽 hook)

行为契约:**`useColumnResize` 返回 pointerdown handler。按下后捕获指针、注册 document 上 pointermove
/ pointerup / pointercancel,移动时根据 startX/startW 算新宽度(clamp 到 [min,max])调 setCurrent;
拖动期间全局强制 col-resize 光标;松开(或 pointercancel、窗口失焦)移除监听与全局光标,恢复 userSelect。**

用 pointer 事件而非 mouse 事件:触摸拖动只产生 pointer / touch 事件、没有兼容 mousemove(第 251 轮:触摸拖侧栏分隔条宽度不变,
dock 分隔条用 dockview 的 pointer 事件正常)。分隔条须 `touch-action: none`(`touch-none`),否则触摸移动被浏览器当滚动手势、
发 pointercancel。刻意差异:VSCode `sash.ts` 鼠标走 mousemove / mouseup、触摸另走 `Gesture`(`EventType.Start/Change/End`)两套,
这里一套 pointer 事件覆盖两者。

## 模块

| 文件 | 职责 |
|---|---|
| `src/lib/use-column-resize.ts` | hook + clampWidth/computeNewWidth(纯函数已有 spec) |

## 关键行为

### onPointerDown 回调

- preventDefault()(鼠标按下不把焦点抢到分隔条、不起文本选择;e2e `sidebar-drag-resize` 守护焦点不变)
- 记 startX / startW
- `setPointerCapture(pointerId)`(指针移出分隔条 / 窗口也继续收到事件;指针已不活动而抛错时忽略,照常按 document 监听拖动)
- 注册 document pointermove + pointerup + pointercancel、window blur
- 全局强制光标 `forceDragCursor(document, 'col-resize')`(`src/lib/drag-cursor.ts`:注入 `* { cursor: col-resize !important; }`,
  同 VSCode sash.ts;此前只设 body cursor,拖过最小宽度、指针经过活动栏按钮等自带光标的元素时被覆盖成手形 —— 第 244 轮 B4,
  e2e `sidebar-drag-clamp-ui`);body userSelect = 'none'

### pointermove

- 计算新宽度 → setCurrent(可被 clamp 到 [min, max])
- 兼容 mouse 事件不驱动(不重复计算)

### pointerup / pointercancel / 窗口失焦(收不到 pointerup)

- 移除监听
- 移除全局光标,还原 body userSelect

### 多次拖拽

- 每次 pointerdown 重新读 getCurrent → 互不影响
