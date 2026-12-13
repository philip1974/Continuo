## 模块

| 文件 | 职责 |
|---|---|
| `src/theme/ThemeProvider.tsx` | 主题模式 / 系统跟随 / `.dark` class 切换;mode 唯一存储为设置值 `general.theme` |
| `src/styles/design-tokens.css` | 唯一 MD3 色板(亮+暗双套,暗色即 Continuo IDE 色板;源自已废弃的 Nous shell-ui,现由本仓库维护) |
| `src/styles/theme.css` | Continuo 自有槽位(`--md-debug-*` / `--md-fg-dim` / `--wm-radius-*` 等)+ `@theme inline` 把 `--color-*` 私有 token 映射到 `--md-*` |
| `src/design/*` | design 基础组件(本仓库维护) |

## 关键行为

### ThemeProvider

- 默认 mode = `'dark'`(Continuo 暗色优先,无存储值时);设置值非法也兜底 `'dark'`
- mode 的唯一存储是设置值 `general.theme`(values-store):设置页切换 / 别窗同步即时生效;`setMode` 写同一设置值
- 旧版独立键 `layoutmotion.theme.mode`:启动时一次性迁移(设置值尚无且旧值合法才写入),之后删除
- localStorage 受限(getItem / setItem 抛)不崩:读兜底 dark,写失败仍更新内存态与 class
- `mode === 'system'` 时跟随 `prefers-color-scheme` 媒体查询
- mount 后 `<html>` 加 `dark` class(若 resolved=dark)/移除(若 resolved=light)
- `useTheme()` 暴露 `{ mode, resolved, setMode }`

### Token 完整性

- `design-tokens.css` 在 `:root`(light)与 `.dark` 下的 `--md-*` 变量数量必须**严格相等**(亮/暗对称)
- `theme.css` 必须导入 `design-tokens.css`;色板单层:`theme.css` 不覆盖 `design-tokens.css` 已定义的任何 `--md-*`,Continuo IDE 暗色值直接写在 `design-tokens.css` 的 `.dark`
- Continuo 自有 `--md-*` 槽位(`--md-debug-*` / `--md-fg-dim` / `--md-rating`)在 `theme.css` 的 `:root` 与 `.dark` 都给值
- Continuo 的 `--color-*` 私有 token 必须全部通过 `var(--md-*)` 解析(不许字面 hex)
- `--md-fg-dim`(次要弱化正文)两主题各自取值,对 `surface` / `surface-container` / `surface-container-high` 均 ≥ 4.5:1;
  `text-fg-dim` / `text-fg-muted` 不叠透明度修饰(`/60` 等会把正文压到 AA 以下)
- `--md-rating`(评分星,`text-rating`)两主题各自取值,对 `surface` / `surface-container-low` / `surface-container` ≥ 4.5:1
- `--md-focus-ring`(键盘焦点环)两主题同一语义:对齐 VSCode `focusBorder`,独立于强调色 primary 的蓝(色相 195–225°,
  light `#0078d4` / dark `#0090f1`),对 surface 阶梯(`surface` → `surface-container-highest`)均 ≥ 3:1
- 组件不用 Tailwind 默认色板(`text-amber-400` 等),统一走语义 token

### Design 组件契约

- 全部位于 `src/design/`,导出从 `src/design/index.ts` 集中
- 渲染时附带 `data-variant` / `data-size` / `data-active` 等 data-attribute 用于 CSS 选择
- 接受 `className` prop,合并到 `wm-*` 基类后(不覆盖)
- 完全用 `--md-*` / `--wm-*` token,组件 CSS 不出现字面 hex

### 关键 token 组合对比度(`contrast.spec.ts`)

- 两主题:`--md-syntax-*` 在画布 / 当前行(state-hover 叠层)/ 调试执行行(`--md-debug-exec-line` 叠层)上 ≥ 4.5;选区
  (`--md-editor-selection`)上注释 ≥ 4.5、正文 ≥ 7、其余语法色 ≥ 4,选区对画布 ≥ 1.2;执行箭头对 surface 阶梯 ≥ 3;占位文字用
  `--md-fg-dim`(对 surface / container-low / container ≥ 4.5)。

### 样式契约(`style-contracts.spec.ts`,按 CSS 源码钉)

- **全局滚动条默认在 `@layer base`**:`theme.css` 的 `* { scrollbar-width: thin; scrollbar-color: var(--md-scrollbar-slider) transparent }`
  (第 239 轮:滑块色原为 outline-variant,改为与终端滑块同一 token —— VSCode 全局一律 `scrollbarSlider.background`;ScrollArea 不再
  另设 `--md-outline`,沿用全局)
  写在 base 层,不留未分层副本 —— 未分层规则压过所有 @layer(与特异性无关),调用方 utility(编辑器 tab 栏
  `[scrollbar-width:none]`)与 design 组件(ScrollArea)才能覆盖。实际计算值由 e2e `editor-tabs-scrollbar-hidden` 断言。
- **滚动条只用标准属性(第 189 轮)**:Chromium 121+ 元素设了 `scrollbar-width` / `scrollbar-color`(非 auto)即忽略整组
  `::-webkit-scrollbar*`,全局对所有元素都设了,原 10px / 圆角 / 悬停加深与 ScrollArea 6px 规则从未生效 → 删除;`src` 下 CSS
  不再写 `::-webkit-scrollbar*`。
  **刻意差异**:保留标准属性(macOS 覆盖式滚动条照常按系统「滚动时显示」淡入淡出,接近 VSCode 自绘滚动条悬停 / 滚动时才显示;
  改用 webkit 伪元素会变成常显的经典滚动条),代价是没有 VSCode `scrollbarSlider.hoverBackground` 的悬停加深。
- **dock tab 栏自绘滚动条(第 240 轮)**:dockview 的 `.dv-scrollbar`(tab 溢出时悬停 / 滚动显示)只认
  `--dv-scrollbar-background-color`,未设时回落 `rgba(255,255,255,0.25)`,亮色白底几乎看不见。`dockview.css` 设为
  `var(--md-scrollbar-slider)`(同全局 / 终端滑块;dockview 无悬停 / 拖动变量,同上无悬停加深);只给 `::-webkit-scrollbar-thumb`
  用的 `--dv-tabs-container-scrollbar-color` 在全局 `scrollbar-color` 下失效,不设。实际计算值由 e2e `dock-tab-scrollbar-color` 断言。
- **design CSS 在 Tailwind `components` 层**:`tailwind.css` 以 `@import "../design/index.css" layer(components)` 引入,
  `index.css` 汇总 `src/design/` 全部组件 CSS,组件 `.tsx` 不再各自 `import './X.css'`(否则会打出一份 unlayered 副本)。
  Tailwind v4 层顺序 theme < base < components < utilities,而 unlayered 样式压过任何 layer —— 不在层里时调用方传给
  design 组件的 className(`@max-md:hidden`、`w-24`、`overflow-x-auto` 等)会被组件基类静默覆盖
- 可聚焦控件键盘焦点一致:`Button` 与 IconButton / NavRailButton / SegmentedControl / TabNav 同为 `:focus-visible` 2px `--md-focus-ring` 轮廓
- 原生 `<button>`(design 不适用、注释说明原因的行内文本按钮,如状态栏)、`<a href>` 链接、可 Tab 到的自定义控件
  (tabindex≥0)、`<summary>`:`theme.css` 的 `@layer base` 给
  `:where(button, a[href], [tabindex]:not([tabindex="-1"]), summary):focus-visible` 1px `--md-focus-ring` 实线轮廓
  (VSCode focusBorder),不落回系统强调色;`:where` 零特异性,design 组件 / utility(FileRow)/ dockview.css 可覆盖;
  不含 contenteditable(CodeMirror / ProseMirror 内容区聚焦不画轮廓);原生复选框 / 单选框
  (`:where(input[type="checkbox"], input[type="radio"]):focus-visible`)同一规则;原生按钮不得
  `outline-none` 而不补 `focus-visible:outline-*`
- `Input`:`aria-invalid="true"`(设置页数值越界、新建文件名非法等)→ `--md-error` 描边,聚焦时保持错误色
  (VSCode inputValidation.errorBorder);规则在 `:focus` / variant 之后,同特异性时后者胜
- `Input type="number"` 不画原生 spin 按钮(`appearance: textfield` + `::-webkit-inner/outer-spin-button` `appearance: none`;
  第 145 轮,原生按钮按系统控件绘制不随主题,暗色下是白底按钮)。同 VSCode `settingsEditor2.css` / `searchEditor.css` 隐藏设置页
  数值项与搜索编辑器上下文行数框的 spin 按钮;↑ / ↓ 键仍增减。
- **主题根 `color-scheme`**(第 145 轮):`theme.css` 末尾 `:root { color-scheme: light }`、`:root.dark { color-scheme: dark }`
  (高对比深色与 `.dark` 同挂 → dark,高对比浅色 → light)。此前全应用无声明,原生控件(未勾选复选框 —— 设置页权限勾选、移动确认
  「不再询问」;取色器等)在暗色 / 高对比深色下按浅色绘制。popout 子窗共用样式表与 `<html>` 主题 class。放文件末尾:token 规范
  按第一个 `:root` / `.dark` 块解析色板。已核对 light / dark / hcDark / hcLight 下编辑器、Markdown、设置页、终端、popout 子窗
  同一次运行里强制 `normal` 与本声明的截图逐像素一致(只差光标闪烁);应用内无 iframe / webview。e2e:`tests/e2e/theme.spec.ts`
  「原生控件按主题明暗绘制」。design 层无 Checkbox 组件,原生勾选框保留(不新建)。
- 有不透明底色的控件 hover 用 MD3 state layer 叠加(`background-image` 叠 `--md-state-hover`),不把底色换成半透明
- `SegmentedControl`:轨道 1px `outline-variant` 描边;选中项 `secondary-container` 底 + `on-secondary-container` 字 +
  1px `primary` 描边(指示对轨道 ≥ 3:1);未选中项同宽透明描边,切换不抖动;窄容器时轨道不超出容器(`max-width: 100%`),
  放不下时选项整项换行(`flex-wrap`),文字包在 `.wm-segmented-label` 内不折行、单项仍放不下时省略号截断(不再被压成每字一行)
- `MenuItem`:Radix 菜单原语注入的 `[data-highlighted]` 与 hover / focus-visible 同为 state-hover 底;`trailing`(快捷键 / 计数)靠右、`--md-fg-dim`
- 浮层阴影统一:Explorer 右键菜单 / DropdownMenu / 终端搜索条用 `shadow-popover`,Toast 用 `var(--wm-shadow-popover)`;
  Toast 关闭按钮 hover 为 state-hover 背景
- `Badge`:`size="xs"` 为 4px 圆角矩形小标签;`accent-soft` 与其它 `*-soft` 同构;设置 / 插件 / 快捷键 id 与单位、市场
  Verified / 维护者 / 新账号标签统一用 `Badge`,不手写;全应用无小于 10px 的任意字号

- `TruncateStart`(路径等尾部更重要的单行文本):外层 `direction: rtl` + `text-overflow: ellipsis` + `text-align: left`,
  溢出从行首截断、省略号在左;文本在 `dir="ltr"` 内层(`unicode-bidi: isolate`),开头的 `/` 等中性标点不被重排;
  完整文本默认进 `title`;可选 `children` 替换内层的富文本渲染(须是同样的字符,如搜索命中 `<mark>`),`title` 仍取 `text`
  双向算法 L1 会把行尾空白与 Tab(段分隔符)重置成 rtl 层级(isolate 挡不住,搜索预览前文 `x = ` 的空格跑到行首、`foo\tbar`
  两段对调):内层末尾由 CSS 生成 LRM(`::after { content: "\200E" }`),`text` 里的 Tab 按 8 列制表位展开成空格(`children` 由调用方负责)
- `EmptyState`(面板 / 区块空态):占满可用空间(`flex: 1 1 auto`)并居中,`on-surface-variant` 正文色,无边框
- `Tabs`(面板内竖向视图切换):选中项与设置页导航同一样式 —— 左侧 2px `primary` 竖条 + `surface-container-high` 底,
  不用填充描边药丸

### MenuItem / Badge 组件契约(`components.spec.tsx`)

- `MenuItem` 透传 `ref` 与其余 button 属性(可作 Radix `ContextMenu.Item asChild` 的子元素),`onClick` 可省略;
  `trailing` 渲染在截断 label 之外;`checked`(可选 `checkKind="radio"`)→ `menuitemcheckbox` / `menuitemradio` + `aria-checked`,
  前置勾(未勾选占位对齐),菜单方向键漫游同样经过这两类项(`use-menu-keyboard`)
- `Badge` 默认 `size="sm"`(胶囊),`data-size` / `data-variant` 写入 DOM

### TabNav unfocused(`components.spec.tsx`)

- `TabNav unfocused`(所在窗格不是活动的,如不是本窗口活动编辑器组的组)→ tablist 标 `data-unfocused="true"`;其活动 tab 保留选中底色、
  去掉强调下划线、文字用 `--md-on-surface-variant`(VSCode `tab.unfocusedActiveForeground` / `unfocusedActiveBorder`);
  只用语义 token,亮 / 暗同一规则

### TabNavItem 关闭动作、未保存与宽度(`components.spec.tsx` / `style-contracts.spec.ts`;VSCode `multieditortabscontrol.css`)

- 有关闭按钮的未保存 tab:圆点画在关闭按钮里(同一个 tab 动作),关闭按钮未悬停时只画 ●、悬停时换 ✕;关闭按钮名称不变,未保存
  描述仍经 `aria-describedby` 关联。固定 tab(图钉)/ 无关闭动作时圆点单独显示(VSCode 固定且未保存用一个 pinned-dirty 图标,
  这里是图钉 + 圆点)
- 关闭动作可见度:活动 / 未保存 / 悬停的 tab 显示 —— 所在 tablist 无 `data-unfocused`(活动编辑器组)时不透明,有时 0.5;其它 tab
  不显示;tab 有键盘焦点(`:focus-visible`)时不透明
- 宽度同 `workbench.editor.tabSizing` 默认 `fit`:`width: 120px; min-width: fit-content`,不收缩、无上限,长标题完整显示,溢出由
  调用方的横向滚动处理(TabNav 目前只用于编辑器 tab 栏)

### TabNavItem trailing 槽位(`components.spec.tsx`)

- `trailing`(如 git 状态字母)渲染在会截断的 `.wm-tab-nav-item__label` 之外、未保存圆点之前,`flex: 0 0 auto` 不收缩:
  标题(含目录说明)过长时只截断标题,徽标始终可见(VSCode tab 装饰徽标);不并入 tab 可访问名;不传则不渲染槽位

### TabNavItem 关闭与焦点(`components.spec.tsx`)

- 结构(axe aria-required-children / nested-interactive;VSCode multiEditorTabsControl 同为 div[role=tab] 内含关闭动作):
  tablist 的子元素只有 role=tab(根 div 本身);标题、未保存圆点、关闭按钮都在 tab 内;关闭按钮是不可聚焦的
  `span[role=button]`(tab 的子元素是 presentational,不能有可聚焦控件),键盘 / 读屏用 Delete 或 ⌘W 关闭;tab 名称经
  aria-labelledby 只取标题。tab 自身处理 Enter / Space 选中(只处理 tab 自身的按键,children 里的控件不受影响);
  disabled → aria-disabled,点击 / 键盘 / × 都无效,方向键跳过

- 有 `onClose` 且未 `disabled` 的 tab:中键单击(`auxclick` button=1)调用 `onClose`(与点 × 同一路径,未保存 tab 的确认由
  调用方负责),不触发 `onSelect`;中键按下 `preventDefault`,不进入浏览器中键自动滚动 —— 与 dock tab(SharedTab)中键关闭一致
- 右键 auxclick、左键按下不关闭;无 `onClose` 或 `disabled` 的 tab 中键既不关闭也不拦默认行为
- 键盘关闭:聚焦 tab 时只认 `Delete`,**不认 Backspace**(焦点停在 tab 上时用户常以为还在编辑器里打字,退格即误关 tab;
  与 dock tab SharedTab 同规则,VSCode tab 上也无退格关闭)
- `onClose(source)`:Delete 为 `'keyboard'`,× / 中键为 `'pointer'`。键盘关闭后焦点留在 tab 栏(WAI-ARIA APG tabs:删除 tab 后焦点
  移到相邻 tab;VSCode tab 无 Delete 关闭):下一帧该 tab 已移除、tab 栏仍在且焦点在栏内或已丢失时,聚焦原位置处现在的 tab
  (原右侧,没有则左侧);tab 未移除(调用方弹确认框)/ 焦点已被移到栏外 / 栏已空 → 不动。调用方对留下了 tab 的键盘关闭不再另行交接焦点
- 鼠标点击选中 tab 时,在 `onSelect` 之后额外回调可选的 `onMouseSelect`(调用方据此把焦点交回内容);键盘 Enter / Space
  合成的 click(`detail === 0`)只 `onSelect`,焦点留在 tab
