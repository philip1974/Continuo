# 窗口位置 / 尺寸 / 焦点的重启恢复

对齐 VSCode(`windowsStateHandler` + `WindowStateValidator.validateWindowState` + 辅助窗口 `auxiliaryWindowsMainService`):
每个窗口记住自己的位置、尺寸、最大化 / 全屏;重启按显示器校验后恢复;恢复后键盘焦点在主窗活动编辑器。

## 1. 主窗口几何(`window-state.spec.ts`、`window-state-persist.spec.ts`)

- explorer.json 每个窗口段有 main 独占字段 `windowState`:`{ bounds: {x,y,width,height}, isMaximized?, isFullScreen? }`。
  `bounds` 取 `getNormalBounds()`(最大化 / 全屏前的普通矩形),最大化 / 全屏另记布尔。
- 记录时机:窗口关闭(`close` 时窗口可见才取,隐藏中的窗口状态不可信)与 ⌘Q 退出(flush 通过后、隐藏窗口前取,并在退出流程里
  **等待落盘** —— 关窗 `closed` 的异步写在退出时不被等待)。
- **应用整体隐藏(macOS ⌘H)时照记**(第 304 轮;`canCaptureWindowState`,`window-state.spec.ts` / `wiring.spec.ts`;VSCode 退出
  保存窗口状态不看可见性):此时各窗口 `isVisible()` 为 false 但几何有效,此前被当作「隐藏中的窗口」跳过,隐藏状态下退出把旧几何
  写盘。只有关窗 / 退出流程自己隐藏的窗口(关窗流程在途 `closeFlowReleases`,或已 flush 待关 `flushedOnQuit`)在应用隐藏时
  仍跳过。e2e `window-state-restart.spec.ts`「应用隐藏(macOS ⌘H)时退出」。`captureWindowState` 按判定结果跳过的接线由
  `dock-layout-per-window-seq/close-flush.spec.ts` 行为钉住(不可见且应用未隐藏的窗口关闭不写几何;应用隐藏时照写、关窗流程
  隐藏之后的值不写)。
- 字段是 main 独占的(同 `layout` / `lastClosedAt`):renderer 写盘合并时保留盘上值,`explorer:read` 返回前剥离。
- 向后兼容:旧文件没有该字段 → 按新窗口处理(默认尺寸)。字段畸形(非有限数 / 非正尺寸)→ schema 拒(整个段按既有损坏处理)。
- 建窗时(VSCode `validateWindowState` 思路):保存的矩形与某个显示器**工作区**的交集在两个方向都 ≥ 128px(窗口本身更小则取
  窗口尺寸)才采用 —— 取交集最大的那块显示器,尺寸收进其工作区、位置平移进其工作区(标题栏总可达);多块显示器都不满足
  → 弃用保存值,按新窗口处理。**只剩一块显示器时从不弃用**(VSCode `validateWindowState` 单屏分支):收进它的工作区,最大化照样
  恢复 —— 此前拔掉外接屏后,保存在外接屏上的窗口一律按新窗口开成默认尺寸,原尺寸 / 最大化全丢。最大化 / 全屏在建窗后立即恢复(同 VSCode `CodeWindow` 构造里
  `maximize()` / `setFullScreen(true)`;二者取一,全屏优先,同 VSCode `WindowMode`)。
- **全屏只在主动重启后恢复**(`new-window-state.spec.ts`;VSCode `getNewWindowState`:上次会话的全屏只在 `wasRestarted` 或
  `window.restoreFullscreen`(默认 false,Continuo 无此设置项)时保留):普通启动(⌘Q 后再打开)与同一会话里重开关掉的窗口
  一律按普通窗口开在保存的普通矩形(记录里的全屏标记照存)。主动重启 = 插件安装后「立即重启」:退出确定、`app.relaunch()` 前在
  userData 写 `relaunch.marker`(VSCode `lifecycle.quitAndRestart`),下次启动建窗前读到即删除,本进程此后建的窗口都按保存值
  恢复全屏。恢复全屏没进入(macOS 在别的窗口进出全屏空间的过渡期间忽略请求,重启时多个窗口相继建出)→ 与 popout 同一函数
  (`applyPopoutWindowMode`)隔 1s 重试,最多 3 次,期间进入过全屏 / 最大化即停(`fullscreen-restore.spec.ts` 接线、
  `popout-window-mode.spec.ts`;e2e `tests/e2e/quit-window-lifecycle.spec.ts`)。
- 多个全屏主窗口(`fullscreen-restore.spec.ts`;VSCode `windowsStateHandler.saveWindowsState`,electron#34367:macOS 同一
  显示器一次只能恢复一个原生全屏窗口):⌘Q 退出保存时(仅 macOS)最后活动的窗口总记为全屏;其余窗口按窗口顺序,每块显示器
  只有第一个(该屏已有最后活动的全屏窗口则没有)记为全屏,其余记普通。显示器取记几何时窗口所在显示器
  (`screen.getDisplayMatching(getBounds())`,不落盘)。单个窗口关闭时照原样记。
- 新窗口(⇧⌘N / 无保存值,VSCode `getNewWindowState`):默认 1280×800(不超过工作区),在鼠标所在显示器居中;再按
  VSCode `ensureNoOverlap` 错开 —— 只要有已开窗口与它同 x 或同 y,就各 +10px,直到不重合。
- **沿用刚关掉的最后一个窗口**(`new-window-state.spec.ts`;VSCode `lastClosedState` /「First Window」):非退出流程中关掉最后
  一个主窗口时在主进程内存记下它的几何(不落盘);之后没有开着的主窗口时新建的窗口(macOS 点 Dock、⇧⌘N、打开文件夹且该窗口段
  无自己的保存值)沿用它的位置尺寸 / 最大化(经同一显示器校验,不通过则按新窗口;全屏按上一条规则)。建出任一主窗口即清掉;
  还有开着的主窗口时照常居中 + 错开。e2e:`tests/e2e/macos-native-integration.spec.ts`。

## 2. popout 子窗口(`window-state.spec.ts`、`popout-restore-position.spec.ts`、`popout-restore-focus.spec.ts`、`popout-restore-settle.spec.ts`)

- 建窗位置同主窗口:只剩一块显示器时收进它、保留存下的尺寸(此前拔掉外接屏后回到默认 800×600);多块显示器都不满足才按默认
  尺寸在主显示器居中。
- dockview 6 的 `PopoutWindow.dimensions()` 把子窗序列化成**屏幕绝对坐标**(`screenX/screenY` + `innerWidth/innerHeight`),
  但恢复时 `addPopoutGroup` 又加了一次主窗原点(`window.screenX + box.left`)→ 每次重启往右下漂主窗原点的距离。
  renderer 在 `fromJSON` 前把 popout 位置换算成相对主窗原点(`popoutsForRestore`),dockview 加回原点后即原值。
- 子窗 url 不信存盘值:dockview 把建窗时的完整 url(`file:///…/index.html?popout=1`)存进布局并原样 `window.open`,应用路径
  一变(mac 未签名包 App Translocation、移动 .app、Windows portable、dev 端口变化)主进程按「与当前 renderer 入口完全一致」
  拒绝,popout 恢复失败、组被并回主窗。`popoutsForRestore` 同时把每个 popout 组的 url 换成当前构建的
  `popoutUrlFor(location.href)`(VSCode 辅助窗口状态只存位置,不存 url);主进程信任校验不放宽。e2e:
  `tests/e2e/popout-restore-moved-app.spec.ts`(构建复制到另一目录后启动,popout 照常恢复)。
- 主进程不再用固定 800×600 覆盖 `window.open` features:解析 `left/top/width/height`(屏幕坐标;width/height 是内容尺寸 →
  `useContentSize`),尺寸不小于子窗最小尺寸 400×270,位置按与主窗同一显示器校验(看得见的收进所在工作区,同主窗);校验不过
  (屏已拔掉 / Windows 上的负坐标)或缺失 → 默认 800×600(不超过工作区)在**主显示器**工作区居中,**明确给出 x / y**(VSCode
  `validateWindowState(...) ?? defaultAuxWindowState()`;只给尺寸时 features 里不可用的位置仍可能被采用,窗口拖不回来)。
- 恢复出来的 popout 以不抢焦点的方式显示(`showInactive`),主窗保持键盘焦点(VSCode 恢复辅助窗口后焦点仍在主窗)。
  主进程在 `layout:read` 返回布局时登记该窗口将恢复的 popout 数(限时),随后由该窗口打开的那么多个子窗走不抢焦点显示;
  用户主动弹出的子窗照常获焦。
- **popout 最大化 / 全屏**(`popout-window-mode.spec.ts`;VSCode 辅助窗口 `createState()` 存 bounds + mode,
  `auxiliaryWindowsMainService` 按 `window-maximized` / `window-fullscreen` 建窗后套用):dockview 只存子窗当时的
  screenX/Y + innerWidth/Height,最大化 / 全屏时退出存下的是铺满屏幕的尺寸、也不记状态 → 重启成铺满屏幕的普通窗口,原尺寸丢失。
  - main 在子窗 maximize / unmaximize / enter-full-screen / leave-full-screen / resize / move 时(建窗时也一次)向打开它的
    主窗推 `window:popout-state`:子窗名、状态(normal / maximized / fullscreen)、普通矩形(`getNormalBounds()` 换算成
    dockview position 的口径:窗口左上角 + 内容尺寸;窗框尺寸只在普通状态下量,全屏时标题栏隐藏)。隐藏中的子窗不推
    (⌘Q 退出流程先隐藏全部窗口,其间的状态不可信,同主窗 `windowState`)。
  - renderer 写布局时,最大化 / 全屏的 popout 组 position 改用普通矩形、并标 `windowMode`;状态变了即标脏落盘(最大化 / 还原
    不一定触发 dockview 布局变更)。
  - `layout:write` 把 `windowMode` 从布局摘出,存窗口段 main 独占字段 `popoutWindowModes`(`{ id, mode, position }`;新增字段 →
    旁挂 `explorer-ext.json`;explorer.json 的布局里是普通矩形,0.2.15 照普通尺寸开子窗)。不随文件夹快照走(同 `windowState`)。
  - `layout:read` 按组 id + position 与布局对得上的项登记(降级期间旧版本挪过的子窗不套用),按 `popoutGroups` 顺序记下各组;
    dockview 按该顺序逐个恢复开窗(子窗名是新分配的组 id,与布局里的组 id 无关),故按**开窗次序**认领:第 N 次恢复开窗 =
    第 N 个组,且 window.open features 的位置尺寸与该组相符(容差 1px;前面的组没开出来 → 往后找第一个相符的续上)—— 两个
    位置尺寸相同的子窗只最大化其一,重启后不会套到另一个上。认领到 → 以普通矩形建窗,`did-create-window` 里先订阅状态推送(量窗框)、`showInactive`,
    再 `maximize()` / `setFullScreen(true)`(macOS 在别的窗口进出全屏空间的过渡期间会忽略全屏请求 —— 没进入就隔 1s 重试,
    最多 3 次)。还原后回到普通尺寸。用户主动弹出的子窗不套用。
- **popout 尺寸统一用 DIP**(第 145 轮;`popout-window-mode.spec.ts`、`popout-restore-position.spec.ts`;VSCode 辅助窗口
  `createState()` 按主进程 `getBounds()` 记):dockview 存的宽高是子窗 `innerWidth / innerHeight`(CSS px,缩放级别非 0 时被
  缩放倍率除掉),恢复时主进程按 DIP 建窗 → 每次重启按倍率缩小(zoomLevel 2:640×480 → 444×333 → 308×231)。
  - 写布局时普通状态的子窗也用 main 推来的普通矩形(DIP);main 在子窗 `show` 时也推一次(恢复的子窗以 show:false 建出,
    订阅时那次推送被「隐藏不推」跳过,不动它就一直没有状态)。还没收到状态的子窗把宽高按当前缩放倍率(所有窗口统一)换回 DIP。
    普通 → 普通的推送不单独标脏(移动 / 改尺寸 dockview 自己触发布局变更)。
  - 新弹出:`popoutPanel` 把组元素矩形(相对主窗视口,CSS px)按缩放倍率换成 DIP 作为 `addPopoutGroup` 的 position(倍率 1
    交给 dockview 默认)。
  - 旧数据(按 CSS px 存的)无法得知当时倍率 → 原样恢复,之后按 DIP 存,不再继续缩小。
  - e2e:`tests/e2e/window-state-restart.spec.ts`「缩放级别 2」。
- popout 恢复在途时不写残缺布局(`popout-restore-settle.spec.ts`):dockview `fromJSON` 把 popout 组逐个延时开窗、等子窗
  load 后才挂上,此前 `toJSON` 既不在 grid 也不在 `popoutGroups` 里。布局快照写盘(⌘Q / 关窗 flush、自动保存)先等恢复落定
  —— 登记的 popout 全部挂上、开窗失败(dockview 已收回主窗)或限时 5s(远小于关窗 flush 回执上限)—— 再 `toJSON`;
  否则启动后很快退出 / 关窗会把「没有 popout」的布局落盘,下次启动 popout 与其面板永久丢失。

## 3. 重启后焦点(`restore-focus.spec.ts`)

- 启动恢复(explorer 段 + 编辑器 tab 读盘)结束且 dock 布局已恢复后:若有活动编辑器 tab、主窗活动面板是编辑器、焦点仍在
  `body` → 把焦点交给编辑器内容(可直接键入;编辑器懒加载未挂上时逐帧等,限时后退到面板默认落点)。
  落点只取可见的(`findContentFocusTarget`):活动 tab 是 Markdown 预览时聚焦预览区(只读 ProseMirror,`data-editor-focus-target`),
  不落到排在它之前、Crepe 链接浮层(display:none)里的输入框 —— 此前聚焦它无效后即结束,焦点停在 body。聚焦后焦点仍在 `body`
  (没生效)→ 不结束,继续逐帧再试、限时后兜底(e2e `window-state-restart.spec.ts`「活动 tab 是 Markdown 预览」)。
- 不抢:用户在此期间按过键 / 点过鼠标,或焦点已在别处(非 body),或活动面板不是编辑器(终端等),或没有打开的 tab。
- 主窗活动面板是设置(编辑器区里的设置编辑器)→ 同样在焦点仍在 `body` 时聚焦其搜索框(没有编辑器 tab 也聚焦;VSCode 恢复后
  聚焦活动编辑器,设置编辑器获焦即 focusSearch)。设置面板自身不在挂载时 autoFocus:它在非活动组时重启不抢焦点、不把所在组
  变成活动组(e2e `settings-restore-focus.spec.ts`)。
- 「活动面板」是**主窗正显示的**活动面板(`mainWindowActivePanel`):恢复期间 dockview 挂上 popout 子窗时把子窗的组设为
  活动组,不因此放弃(此前主窗焦点留在 body);popout 恢复落定时活动组改回主窗的组(`workbench-editor-commands` 第 8 条)。
  VSCode 没有编辑器时焦点落在空编辑组;Continuo 的空编辑组没有可键入目标,不做额外聚焦。

## 4. 多显示器建窗后再设一次 bounds(`multi-display-bounds.spec.ts`)

- VSCode `CodeWindow.applyState`(issue #74872 / #146499)/ 辅助窗口 `auxiliaryWindow.applyState`:macOS / Windows 上多于一块
  显示器时,目标屏分辨率比主屏大,构造参数给的 bounds 不一定按目标屏生效 → 建窗后再 `setBounds` 一次。单屏 / Linux 不做。
- 主窗:`new BrowserWindow` 后先再设 bounds,再恢复最大化 / 全屏(还原后回到这个普通矩形)。新窗口(默认尺寸居中)同样再设
  (bounds 总是明确的,同 VSCode 只要求四个值都是数)。
- popout:`did-create-window` 里按建窗参数(`options` 的 x / y / 内容宽高)再设,宽高按当前窗框换算成外框(`useContentSize`);
  先于量窗框 / 推状态与套用恢复的最大化 / 全屏。
