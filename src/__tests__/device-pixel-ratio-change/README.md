# 窗口缩放比例(devicePixelRatio)变化后重算像素相关布局

行为契约:**窗口换到缩放比例不同的显示器(或页面缩放)后,终端按新的设备像素重算行列,不残留旧屏算出的列数(文字溢出 /
右侧留白)。** 对齐 VSCode `src/vs/base/browser/pixelRatio.ts`(`PixelRatio.getInstance(window).onDidChange`,
`matchMedia('(resolution: Ndppx)')` 每次变化换新 query)与 `xtermTerminal.ts` `getXtermScaledDimensions`(行列按
`devicePixelRatio` 缩放后的 cell 尺寸算)。

## 行为

- **通用监听 `watchDevicePixelRatio(getWindow, onChange)`**(`src/lib/device-pixel-ratio.ts`):
  - 监听 `getWindow()` 的 `(resolution: ${devicePixelRatio}dppx)`;离开该值触发一次 `onChange`,随即按新值换一条 query
    (之后再变仍能听到 —— 每次只听当前值)。
  - `sync()`:元素所在窗口变了(拖进 / 拖出 popout 子窗)→ 改听新窗口、摘掉旧窗口的监听;窗口没变不动;都不触发 `onChange`。
  - `dispose()` 后不再触发;没有窗口 / 没有 `matchMedia`(jsdom)→ 不监听、不抛。
- **终端**(`useTerminal`):DPR 变化时容器 CSS 尺寸不变、ResizeObserver 不触发,而 xterm 的 cell 尺寸按设备像素取整
  (DPR 1→1.5 时 cell 宽 7→7.33 CSS px)→ 下一帧(等 xterm 自己的 DPR 监听先更新 cell 尺寸)请求重算行列
  (`resizeDebouncer.request()`,与容器尺寸变化同一防抖)。监听终端**所在窗口**(主窗 / popout):容器 ResizeObserver 每次回调先
  `sync()`(拖进 / 拖出 popout 时容器重新布局必触发)。终端卸载时摘监听并取消待执行的帧。
- **终端换窗口(拖进 / 拖出 popout 子窗)**:xterm 6 只在 `open()` 时取所在窗口(`CoreBrowserService.window`:DPR、
  `ScreenDprMonitor`、可见性观察、WebGL canvas 的设备像素观察都跟它走),已打开的终端再 `open()` 一次才换成元素现在所在的窗口
  (`CoreBrowserTerminal.open` 开头;不重建 DOM,焦点 / 选区 / 滚动位置不变)。不换的话 popout 里的终端仍按主窗 DPR 算 cell 与
  行列,子窗 DPR 变化时按过期的 cell 重算、主窗 DPR 变化反而改它。对齐 VSCode `terminalInstance.attachToElement`(容器变了 →
  `xterm.raw.open(xterm.raw.element)` + `updateGpuRendererWindow` + `refresh`):容器窗口变了(容器 RO 回调,或面板
  `onDidLocationChange` 落定后的 `reattachWindow`)→ 对同一容器再 `term.open(container)`、`refresh`,并在新窗口的下一帧重算行列;
  窗口没变不再 open。WebGL 渲染器随后在新窗口可见时重建(见 `terminal-webgl`),按新窗口 DPR 取纹理图集。
- **不需要额外处理的**:
  - xterm 自身(换到正确窗口之后)在 DPR 变化时更新 cell 尺寸、重建 WebGL 纹理图集与 canvas 尺寸;Continuo 只缺「按新 cell
    尺寸重算行列」这一步。
  - `@continuo-terminal/react-terminal` 的 `installAtlasGuards` 只听主窗的 focus / visibility / DPR(清图集,多清一次无害);
    popout 里终端的图集按子窗 DPR 由 xterm 自己重建,不依赖它。
  - CodeMirror 6:正文、光标层、选区层、缩进参考线都是 DOM / CSS(CSS 像素定位,浏览器按新 DPR 重新栅格化),
    `@codemirror/view` 不监听 DPR(核实 6.41.1 源码:只有 window `resize` 与 scrollDOM 的 ResizeObserver),
    其 CSS 像素测量值不随 DPR 变化(CDP 模拟 DPR 2 / 1 / 1.25 / 1.5 / 3 实测:`defaultCharacterWidth` 7.828、
    `defaultLineHeight` 18.195 不变,与当场量的字符宽一致),不接入。VSCode 编辑器在 DPR 变化时重算字体信息
    (`editorConfiguration.ts` 订阅 `PixelRatio.onDidChange`)是因为 Monaco 的测量 / 渲染按设备像素对齐,CodeMirror 没有这一层。

## 规范

- `device-pixel-ratio.spec.ts`:`watchDevicePixelRatio` 的监听 / 换 query / 换窗口 / 释放;终端接线。
- `terminal-window-reattach.spec.ts`:容器搬到另一窗口的文档后 RO 回调 / `reattachWindow` 对同一容器再 open、刷新、在新窗口下一帧
  重算行列;窗口没变不再 open。
- e2e `tests/e2e/terminal-popout-dpr.spec.ts`:终端在主窗建好后弹出;子窗 DPR 变化后 xterm 渲染用的 DPR = 子窗 DPR、cell 宽 × 子窗 DPR
  为整数、PTY 列数 = xterm 列数;主窗 DPR 变化不影响子窗终端(DPR / cell / 行列不变)。经 e2e 测试钩子
  `readActiveTerminalRender`(行列 + xterm 渲染所用 DPR 与 cell 宽)读取。
