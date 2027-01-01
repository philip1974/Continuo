# plugin-output-channel — 插件输出通道(`app.output`)与「输出」面板

用户选定的功能:插件作者看插件日志 / 失败原因不必开 DevTools。

## 对齐 VSCode

- `window.createOutputChannel(name)` → `OutputChannel`(`src/vs/workbench/api/common/extHostOutput.ts`:`append` /
  `appendLine`(= append(value + '\n'))/ `clear` / `replace` / `show` / `hide` / `dispose`;`LogOutputChannel` 每行带
  `<时间> [level]` 前缀)。Continuo 取最小必要子集:`name` / `append` / `appendLine` / `clear` / `show`,外加
  `createOutputChannel(name)`(带 `dispose`)。
- 输出视图(`src/vs/workbench/contrib/output/browser/outputView.ts`、`output.contribution.ts`):标题栏下拉切换通道、
  「Clear Output」、「Turn Auto Scrolling Off/On」锁;`output.smartScroll`:内容变化时未锁定就滚到最后一行,用户把光标 /
  视图移离最后一行即锁定、回到最后一行即解锁。
- 扩展的 `console.*`:扩展宿主经 `extHostConsoleForwarder.ts` 转发到窗口的开发者工具控制台,**不**进扩展自己的输出通道。
  Continuo 插件本就跑在 renderer,console 直达 DevTools → 不镜像(保持简单)。

## 刻意差异

- 输出区是只读的分块行列表(不是编辑器),不做虚拟化:10,000 行全部在 DOM 里,写入只增删首 / 末块里的行。
  跨空行选中 / 复制时空行保留(选区文本与通道内容的换行一致;VSCode 输出视图是编辑器,同样保留)。
- 智能滚动:VSCode 按光标(点击 / 键盘把光标移离最后一行即锁定,`onDidChangeCursorPosition` 且 `CursorChangeReason.Explicit`);
  Continuo 输出是只读 `<pre>`、没有光标,改看用户的滚动输入(滚轮 / 按键 / 滚动条)与滚动位置。
- 每个插件**自动**有一个以插件名命名的默认通道(`app.output` 本身就是它;VSCode 要扩展自己创建),宿主把该插件的激活失败、
  加载跳过原因、未捕获错误写进去(VSCode 记进 Extension Host 日志通道)。默认通道首次写入时出现在下拉里。
  错误消息很长时插件帧在附带堆栈的截断点之后，仍按完整堆栈归属到插件(只截显示)。
- 不提供 `replace` / `hide` / LogOutputChannel 的分级方法;通道不持久化(随窗口重载清空,同 VSCode 输出模型)。

## 行为契约(`plugin-output-channel.spec.tsx`、`sdk-contract/shape/runtime-existence.spec.ts`)

- 通道内容按行追加:`append` 不换行、`appendLine` 换行;`\r\n`、单独的 `\r`、`\n` 都是一个换行(VSCode 输出是文本模型,
  同样把单独的 `\r` 当换行),上一次 append 以 `\r` 结尾、下一次以 `\n` 开头时合成一个换行;每通道环形缓冲(≤ 10,000 行、
  ≤ 2,000,000 字符,超出丢最早的行),单行 ≤ 10,000 字符(超出截断加 `…`,本行余下内容丢到换行为止 —— 分多次 append 写同一行
  与单次写入结果一致)、单次 append ≤ 1,000,000 字符(截断);截断都不切开代理对(emoji 跨过上限整个丢掉)。
- 通道下拉顺序:插件通道在前、宿主通道在后,各组按名称 `localeCompare`(VSCode `output.contribution.ts`
  `registerSwitchOutputAction`:扩展通道组 → 内置通道组,组内按标题排序;Continuo 目前只有插件通道,组间不画分隔线)。
- `app.output`:默认通道 id `plugin:<id>`、名 = manifest.name;值不是字符串 → `BAD_INPUT`;`show()` 切到本通道并执行
  「显示输出」命令(`workbench.view.output`)。`createOutputChannel(name)`:名 1–128 字符,每实例 ≤ 16 个,`dispose` 立即移除。
- 插件停用(scoped app 吊销):额外通道移除,默认通道保留(重载后仍看得到上次的输出与失败日志)且仍可 `append`(onunload 记日志);
  `show` / `createOutputChannel` 抛 `PERMISSION_DENIED`。卸载 → 移除该插件全部通道。
- 宿主写入默认通道,行格式 `YYYY-MM-DD HH:MM:SS.mmm [error] <消息>`:
  - 插件转 failed(激活 / 加载 / 渲染出错;被禁用 / 卸载中止的不算)→ 本地化原因(带位置,同插件页)。
  - 无效插件目录(plugin-dev-experience)→「Not loaded: <原因>」,同一原因只记一次。
  - window `error` / `unhandledrejection`、贡献回调(命令 / 按钮…)失败:堆栈最靠栈顶的 `continuo-plugin://<id>/` 帧属于本窗口
    已登记的插件 → 记「Uncaught error: …」/「“<动作>” failed: …」并附堆栈;没有插件帧 → 不记(不拦截默认行为)。
- 「输出」面板:没有任何通道 → 只显示空状态;否则标题栏通道下拉(menuitemradio;按钮可访问名称与悬停提示都是
  「输出通道：当前通道全名」(冒号随语言,`common.label_detail`)—— 窄面板里通道名被截断时悬停可看全,VSCode selectBox 悬停显示选中项)、清除输出、自动滚动开关(`aria-pressed` = 已锁定);
  内容变化时未锁定滚到底;手动上滚即锁定、滚回底部即解锁。切换通道(含面板首次显示)无论是否锁定都滚到新通道末尾,锁定状态
  不变(VSCode `OutputEditor.setInput` 末尾无条件 `revealLastLine()`)。面板隐藏(同组切到别的面板,内容 DOM 被卸下;或别的组最大化,
  DOM 仍在文档、面板 api `isVisible` 为 false)期间当前通道被移除 / 换掉 → 重新显示时同样显示新通道末尾、锁定不变,不写回旧通道的滚动位置(VSCode 移除当前通道
  `showChannel(channels[0])` → `setInput`;输出区标一次性的 `data-keep-scroll-bottom-once`,keepScrollWhileHidden 重新显示时
  写到底部一次随即清除,不依赖 scroll 事件)。新通道不足一屏 → 停在第 1 行,之后锁定、写入再遮住 / 显示仍停在原位置(不被当跟随底部,
  也不写回旧通道的位置;e2e `output-popout-scroll.spec.ts`)。输出文字的字体族 / 字号 / 行高同编辑器
  (`editor.fontFamily` / `editor.fontSize` / `editor.lineHeight`,含编辑器字体缩放;VSCode 输出视图是编辑器)。三语。
- 滚动区本身可获焦(`tabIndex=0`,键盘焦点描边同面板根):鼠标点进输出文字后焦点落在滚动区(不落到外层根),↑ / PageUp / Home 等
  原生键盘滚动与下面的锁定才生效(VSCode 输出视图点击后编辑器获焦,PageUp 离开最后一行即锁定)。焦点在输出区时 ⌘A(其它平台
  Ctrl+A)只选中输出内容,不选中整个页面(e2e `tests/e2e/output-panel-keyboard.spec.ts`)。滚动区标 `data-editor-focus-target`:
  「显示输出」(⇧⌘U)/ F6 / 点输出 tab 后焦点落在滚动区,不落到标题栏的通道下拉按钮(VSCode `OutputViewPane.focus()` 聚焦输出编辑器),
  随即 PageUp 滚动并锁定、⌘A 只选输出(BDD: open-panel-focus)。
- 「自动滚动」按钮图标同 VSCode `registerToggleAutoScrollAction`(图标表示点了之后):未锁定显示锁(codicon lock),
  锁定(toggled)显示开锁(unlock)。
- 智能滚动在高频写入时同样成立(每 2ms 写 20 行):向上滚轮 / 滚动区聚焦时按 ↑ / PageUp / Home → 立即锁定(看输入事件,不等
  scroll 事件 —— Chromium 的滚轮 / 键盘滚动是动画,下一次写入的程序滚动会取消它);程序滚到底的 scroll 回声不改锁(同帧排在
  上滚之后的回声不能把锁解掉);向下滚轮 / 拖滚动条等其余滚动输入之后,scroll 事件按位置判定(滚回底部即解锁)。
  「底部」含最近一次向下滚动输入(按键 / 滚轮)时的底部:End / ⌘↓ / PageDown 的键盘滚动是动画、目标在按键时定,持续写入
  (每秒 20 行)时停下离新的底部差几行,停在按键时的底部也解锁(VSCode `repl.ts` 同理按内容变化前的 `scrollHeight` 判断
  `lastElementWasVisible`);上滚输入 / 指针按下清掉它(拖滚动条按当前底部判断),PageUp 与没到底的 PageDown 仍锁定
  (e2e `tests/e2e/output-panel-keyboard.spec.ts`)。
- 面板显示着正在写入的通道时,同步循环逐行写入不按「行数 × 缓冲大小」变慢:订阅只比内容版本号(O(1)),快照在渲染时取一次
  (React 把同一轮的通知合成一次渲染);`readOutputChannel` 不依赖通知时机,写入后立即读到最新内容。
- 只有用户滚动才改锁(VSCode `outputView.ts` 只认 `CursorChangeReason.Explicit` 的光标移动;`src/lib/user-scroll-intent.ts`:
  滚轮 / 按键 / 指针按下到抬起之后 250ms 内的 scroll 事件,后续 scroll 事件接力)。面板弹出到 popout 子窗 / 关子窗收回主窗、
  同组切走再切回时浏览器把 scrollTop 归零或由 keepScrollWhileHidden 写回,随之的 scroll 事件不改锁:未锁定 → 回到底部
  (输出区未锁定时标 `data-keep-scroll-bottom`,keepScrollWhileHidden 重新显示 / 搬家后写回到底部);锁定 → 停在原位置,
  含另一组活动时 ⇧⌘U 再激活已显示的输出面板(dockview 摘下再插回内容 DOM;VSCode 输出视图一直可见、同一通道不 setInput)
  (BDD: dock-panel-switch-keep-view;e2e `tests/e2e/output-popout-scroll.spec.ts`)。
- 锁定滚动后,满 10,000 行的通道每次写入都丢最早的行:正在看的行保持在视口原位(VSCode 锁定后内容不动 —— 它的输出是编辑器
  模型,删头部行时视图保持在原行上)。通道快照带绝对行号(`firstLine` = 累计丢弃的行数,丢掉 / 清除的行号不复用),面板按绝对行号
  分块渲染(每块 100 行,只有首块 / 末块随写入变化,其余块 DOM 不动)、每行一个元素;提交后按参照行(视口顶部那行,它已被丢掉
  则用最后一个完整行)相对内容顶部的新旧位置之差补偿 scrollTop —— 即丢掉的行的实际高度,含折行的长行;正看着的最早几行本身被丢了 →
  停在剩下的最早一行;参照行全被丢(一次写入或隐藏期间写入超过整个缓冲)同样停在剩下的最早一行(scrollTop 0)。位置按小数 px 量(getBoundingClientRect,不用取整到整数的 offsetTop:行高常是小数,如 18.2px,取整会让
  正在看的行随每次写入上下抖动近 1px),并从上次补偿算出的精确值继续减(不从读回的、已对齐设备像素的 scrollTop 减,否则误差逐次
  累积、视图慢慢漂走):持续写入时行的位置误差不超过半个设备像素。关闭浏览器自带 scroll anchoring(`overflow-anchor: none`),免得两边叠加。未锁定照常滚到底。
  用户正在滚动(同上的用户滚动窗口内)或已在底部时不补偿:补偿设 scrollTop 会打断
  Chromium 的平滑滚动动画,高频写入时就再也滚不到底部解锁;停手后从当时的视图继续锚定。
  面板隐藏期间(同组切走,内容 DOM 被卸下;别的组最大化;即量不到布局、位置全为 0)不补偿、不改参照行(旧实现按全 0 的位置记参照行,
  显示后第一次写入按「0 − 真实位置」补偿,跳到通道末尾);重新显示后(可见性变化后补一次提交,不等下一次写入)按隐藏前的参照行
  一并补偿隐藏期间丢掉的行,基准取隐藏前记下的精确位置(补偿或用户滚动后的位置)—— keepScrollWhileHidden 写回的可能是上次补偿
  之前的位置(补偿的 scroll 事件排在下一帧,卸下前没派发出去)。锁定状态不变(e2e `plugin-dev-experience`「被同组面板遮住 1 秒再显示」)。
  刻意差异:VSCode 输出视图隐藏时 `clearInput`、重新显示 `showChannel → setInput → revealLastLine`,即显示通道末尾(锁定不变);
  本项目沿用 keepScrollWhileHidden 的「锁定时写回原位置」(见上)。
- 无效插件目录被删除 / 改名(不再是无效行且未登记成插件)→ 宿主为它建的默认通道一并移除(同卸载);修好登记成插件的沿用同一通道。
- `plugin-output-channel-disposed-late-write.spec.ts`(边界审计第 224 轮):createOutputChannel 建的通道 dispose / 插件停用移除后,旧句柄的迟到
  append / appendLine / show 不再把它建回下拉列表(默认通道停用后仍可写,供 onunload 记日志)。
- `plugin-output-default-channel-uninstalled-late-write.spec.ts`(边界审计第 225 轮):插件卸载移除默认通道后,旧的默认通道句柄迟到写入不再
  建回 `plugin:<id>`(停用后默认通道仍保留、仍可写)。
- `plugin-output-closed-handle-recreated-channel.spec.ts`、`plugin-output-default-channel-reinstalled-late-write.spec.ts`(边界审计第 226 轮):
  通道句柄按句柄身份而非通道 id 判断是否关闭 —— 额外通道 dispose / 停用后同名重建,旧句柄的 append / appendLine / clear 不作用于新通道;
  默认通道在插件此后被卸载(含卸载后同 id 重装)后不再可写(按插件通道整体移除次数判断)。
- `plugin-output-recreated-channel-stale-lines.spec.tsx`(边界审计第 230 轮):当前显示的通道 dispose 后同名重建(同 id、行号从 0 重新编号),
  输出面板按通道实例重建内容,显示新通道的行而非旧通道同号行。
