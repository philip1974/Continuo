# terminal-resize-debounce

行为契约:**拖拽改尺寸时,长 buffer 终端的列变化合并成一次 reflow**。

列数变化要对整个 scrollback(最多 20000 行)做 reflow,且每次都给 PTY 发 SIGWINCH 让 TUI 全屏重绘;
侧栏 / 窗口 / 分栏拖拽每帧都会触发。参考 VSCode `TerminalResizeDebouncer`:

- buffer < 200 行 → 立即按容器尺寸 fit(便宜,不防抖)
- buffer ≥ 200 行:
  - 行数变化立即生效(不 reflow,便宜)
  - 列数变化防抖 100ms(拖拽期间连续变化只在停下后 reflow 一次,用最新尺寸)
- 每次实际改变 xterm 网格后,PTY 尺寸随之同步(沿用 perf-audit P9 的去重)
- 面板切回可见 / 激活(`flush`)→ 立即按最新尺寸 fit,撤销未触发的防抖(VSCode 可见时 flush;
  隐藏期间改过的宽度不应在切回后再晚 100ms 才 reflow 闪一下)
- 面板卸载 → 撤销未触发的防抖

## 容器 0 尺寸保留上次行列(`resize-debounce.spec.ts`;e2e `tests/e2e/terminal-split.spec.ts`)

- dockview 最大化某组(⇧⌘Enter / 双击 dock tab)把其它组宽度压成 0(元素不卸载、高度不变);FitAddon 此时按下限
  提议 cols=2 —— 若照做,xterm 与 PTY 缩成 2 列,shell 收 SIGWINCH,期间输出排版错乱、末尾若干行丢失
- 契约:容器(xterm 所在元素)宽或高为 0 时,`request` / `flush` / `fitAndResize` 都**不** fit、**不** resize PTY,
  保留上次行列;挡住前已排队的列防抖到期时同样跳过;恢复显示后按新尺寸 fit 一次
- 参考 VSCode `terminalInstance.layout`(宽或高 <= 0 直接 return)与 `_evaluateColsAndRows`(0 尺寸返回 null)

## 侧栏拖宽不逐像素重渲染终端(`sidebar-width-subscription.spec.ts`)

- 侧栏拖宽每个 mousemove 写 `sidebarWidth`;终端**不**通过 React selector 订阅它(否则每像素所有终端重渲染)
- 拖动期间的 fit 由容器 ResizeObserver 负责;`sidebarWidth` 走 imperative subscribe + 尾随防抖,
  停下 `SIDEBAR_WIDTH_FIT_SETTLE_MS` 后必补一次 fit(RO 漏报兜底)
- `sidebarOpen` 显隐仍在下一帧补 fit(issue #15)

## dockview 尺寸事件合并到下一帧(`dimensions-change-raf.spec.tsx`)

- dockview `splitview.layoutViews` 对每个视图先写 style 再同步调 `layout()` → 同步派发
  `onDidDimensionsChange`;此刻同步 fit 会读脏布局 = 强制同步回流,多视图写-读交错
- 契约:dimensions 变化**不同步** fit;同一帧多次变化合并,下一帧只 `requestFit` 一次(最终 fit 仍执行)
- 面板卸载 → 撤销未触发的帧
