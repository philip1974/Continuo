# popout 契约 (M5)

行为契约——用户感知:

## 触发

- 任意 group 的 tab bar 右侧有"弹出"按钮(箭头图标)。
- 点击 → 当前 active panel 弹出到独立的 BrowserWindow,主窗口该 group 仍存在(若空则被回收)。

## 子窗口外观

- 子窗口标题为应用名 `Continuo`(主窗口标题随活动面板变化,见 `chrome-active-panel`),背景同主窗口为画布色(`WINDOW_BACKGROUND_COLOR`,= 暗色 `--md-surface`)。
- 子窗口最小尺寸与主窗一致:`minWidth` 400 / `minHeight` 270(同 VSCode 窗口最小尺寸;`popout-window-size.spec.ts`)。
- macOS 上点击非活动窗口(主窗与子窗)在激活的同时穿透到被点元素:`acceptFirstMouse`(同 VSCode `defaultBrowserWindowOptions`,
  `window.clickThroughInactive` 默认 true;Continuo 无此设置项)。CDP 合成点击测不到原生首次点击,按源码钉(`popout-window-size.spec.ts`)。
- 子窗口启用与主窗口同款 preload(preload API 可用,renderer 经 `coApi.*` 调用)。
- 子窗口不再渲染 DockShell / Splash / EmptyState,只显示被弹出的 panel。

## 关闭与回收

- 关闭子窗口 → dockview 默认行为把 panel 还给主窗口最近的 group。
- 子窗口 reload(刷新)→ 不崩溃。
- 子窗不被刷新(刷新会清空 dockview 注入子窗的 portal → 黑屏):菜单「重新加载窗口 / 强制重新加载」与命令面板「重新加载窗口」在子窗
  获焦时都**重载所属主窗**(菜单经 `menuCommandTargetWindow` 解析子窗 → 主窗;VSCode 辅助窗口的 Reload Window 同样重载整个工作台),
  子窗随主窗卸载关闭、随 dock 布局恢复(第 286 轮 A1:此前菜单入口作用于子窗而无反应,与命令入口不一致);`reloadMainWindow` 对 popout
  仍直接返回兜底;页面自行刷新由导航守卫拦(见下)。子窗无窗口菜单(Windows / Linux `setMenu(null)`)。主窗有未保存改动时先激活主窗
  再弹「是否保存」确认框(第 287 轮 A1:此前框挂在被子窗遮住的主窗上看不见;见 `dirty-close-confirm/` 主窗 Reload 节)。
- 主进程**不在键盘层拦截**子窗按键(VSCode 辅助窗口同):⌘R / ⌃R / F5 / ⇧F5 原样到达页面 —— 子窗终端 ⌃R(shell 反向搜索)/ F5、
  mac ⌃R「打开最近」、F5 / ⇧F5 调试继续 / 停止照常(第 285 轮 B 组:此前 `before-input-event` 吞掉所有 ⌃R / ⌘R 与带任何修饰键的
  F5)。e2e `popout-window-keys.spec.ts`(`webContents.sendInputEvent` 发原生键;Playwright 的 CDP 合成键绕过 before-input-event)。
- 主窗口关闭 → 所有 popout 子窗口同时关闭(dockview 内部用 beforeunload 钩)。

## 子窗能否打开(window.open 放行)

- 只允许指向本应用自己的 renderer 入口,且判定与主窗的加载方式一致(`electron/main/window-open-policy.ts`):
  - 有 dev server(未打包且设了 `ELECTRON_RENDERER_URL`)→ 只认同源 URL;
  - 否则(已打包,或未打包但直接跑构建产物:预览 / e2e)→ 只认受信的 renderer 文件入口(精确 pathname)。
- 此前只按「是否打包」分支:未打包且没有 dev server 时所有 popout 都被拒,子窗开不出来。
- 且只为 popout 放行:URL 的 query 必须**恰好只有** `popout=1`(`isPopoutOnlyUrl`)。带 `workspace` / `fresh` / `windowSeq` 等启动参数的本应用入口一律拒 —— 否则页面内容(Markdown 预览中键点链接、`target=_blank`)能开出带完整 preload、以攻击者指定目录为根的应用窗口(安全 L1)。
- 有 popout 窗口时退出应用:不因 popout 窗口不应答关窗 flush 而等满 10s(e2e `quit-with-popout`)。

## 窗口不被页面内容带离应用

- 页面发起的跨文档导航(点击链接、`location` 赋值、`location.reload()`、iframe 加载)在**任何 frame** 一律拦下(`installNavigationGuard` 挂在 `will-frame-navigate` 上);dev 与打包版同一套规则。窗口内容只由 main 经 `loadURL` / `loadFile` / `webContents.reload()`(菜单 View → Reload)加载,这些由浏览器侧发起,不经守卫。
- 唯一差异:dev(有 dev server)下放行**主框架刷新到当前同一 URL**(Vite HMR 整页刷新 / `location.reload()`,`isAllowedPageReload`);带别的参数 / 别的入口 / 子 frame / popout 子窗(刷新会黑屏)照拦。打包版不放行。
- 唯一放行:popout 子窗的**首次**加载 —— 尚未提交任何文档的窗口,主框架导航到 `windowOpenHandler` 放行的那种 URL(本应用入口且 query 恰为 `popout=1`)。子窗已有文档后,或目标是别的 URL(如 opener 抢先改 `w.location`),照拦。
- 被拦下的主框架 URL:离开本应用的按与 `window.open` 拒绝分支相同的外链白名单(http / https / mailto,限长)转交系统打开,其余静默丢弃;指回本应用入口的(含打包版的 `location.reload()`)与 DevTools 自身的导航只拦不转交。子 frame 的导航只拦不转交。
- 取舍:打包版此前就是这样全拦(由 topic-45 plugin-isolation spike 守卫顺带承担,该守卫已随 spike 删除),这里显式化并让 dev 一致。dev 下另放行同 URL 刷新,保住 Vite 整页刷新;打包版页面无权自行刷新(漏网的空链接不会让窗口刷新、丢未保存内容)。

## 安全

- 子窗口仍走 `contextIsolation: true` / `sandbox: true` / `nodeIntegration: false`。
- 子窗口的 `window.open` 同样受 windowOpenHandler 管控(同源 allow,外站走 shell.openExternal)。

## 不在本主题验证

- 实际 BrowserWindow 弹出 / 拖拽手感(手测)。
- 多 popout 内存压力(留 v1 收尾压测)。

## 可机检的契约

- `isPopoutWindow()` 在 `?popout=1` 下返回 true。
- `popoutUrlFor(href)` 把 URL 的查询替换为仅 `popout=1`(主窗启动参数不带进子窗)。
- `isPopoutOnlyUrl(url)` 仅在查询恰为 `popout=1` 时为真;windowOpenHandler 放行 = 本应用入口 且 `isPopoutOnlyUrl`。
- `popout-in-flight.spec.ts`(边界审计第 203 轮):弹出在途(子窗已开、未加载完)时再次触发不开第二个子窗;期间面板被关 → 不留空的 popout 组 / 子窗,
  也不写进布局。
- `popout-closed-before-load.spec.ts`(边界审计第 204 轮):在途的子窗没加载完就被关掉(dockview 的 Promise 不落定)→ 再次触发可以重新弹出。
- `popout-in-flight-shared-group.spec.ts`(边界审计第 208 轮):同组(多 tab)面板弹出在途时被关 → dockview 报没弹成,已开出的子窗关掉,不留空白窗口。
