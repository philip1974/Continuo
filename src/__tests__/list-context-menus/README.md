# 列表行右键菜单:搜索结果 / 设置项 / 快捷键(对齐 VSCode)

搜索结果树、设置页的设置项、快捷键页的命令行右键弹出菜单(此前无反应)。外壳复用 tab 右键菜单的 `src/lib/TabContextMenu.tsx`
(Radix ContextMenu + design `MenuItem`,同 Explorer / 终端 / tab 菜单):

- 鼠标右键与 **Shift+F10 / 菜单键**(`src/lib/context-menu-key.ts`)都能打开;键盘打开时菜单定位在行处
  (`keyboardAnchor`:搜索树焦点在树容器上 → 活动行;设置项 → 行上的「更多操作」按钮;快捷键行 → 焦点所在的行内按钮)。
- 搜索结果树的活动行被滚轮滚出视口后仍常驻渲染(`rangeWithPinnedIndex`,同资源管理器焦点行):`aria-activedescendant` 仍指向它,
  Shift+F10 / 菜单键弹**该行**的菜单(VSCode `listWidget` onContextMenu 键盘分支取焦点项,不管是否在视口),不退成只有「全部复制」
  的空白处菜单(`search-context-menu-scrolled.spec.tsx`)。
- 键盘打开的定位点夹在最近滚动容器的可视矩形内(`dispatchContextMenuAt`):行在视口外时菜单贴在列表靠近该行的上 / 下边缘,
  不画到窗口外、不滚动列表(VSCode 锚在焦点元素,`contextview` layout2d 把菜单夹进窗口;这里夹进列表)。资源管理器同。
- **Esc** 关闭后焦点回到打开前的元素(行 / 行内控件 / 结果树);设置项与快捷键行可聚焦(`tabIndex=-1`,不进 Tab 序),
  右键按下即聚焦本行,Esc 后回到本行;回焦后行上画键盘焦点环(`focus-visible` 1px 内嵌 `outline-focus-ring`,与搜索结果树 /
  资源管理器行同一组类,鼠标点击不画;`--md-focus-ring` 对 surface 各级底色亮 / 暗 ≥ 3:1)。
- 菜单画在触发行所在文档:popout 子窗里的搜索面板 / 设置页,菜单画在子窗。
- 触摸 / 笔长按 = 右键所按行(菜单作用于所按行,如搜索结果长按第 N 行「消除」移除第 N 行),见
  `src/__tests__/tab-context-menu/README.md`「触摸 / 笔长按」。
- 不适用的项置灰或隐藏(按 VSCode)。文案三语(en / zh / ko)。复制失败给 toast。

## 搜索结果(`search-context-menu.spec.tsx`,VSCode `MenuId.SearchContext`)

| 行 | 项(同组同序,`─` 为分隔) |
|---|---|
| 文件行 | 消除 / 从搜索中排除此文件类型 / 在搜索中包含此文件类型 ─ 复制 / 复制路径 / 全部复制 |
| 匹配行 | 消除 ─ 复制 / 全部复制 |
| 空白处(有结果) | 全部复制 |

- 菜单开着时视图快捷键不在背后执行:⌘Enter(Alt+Enter)不打开搜索编辑器,⌥⌘C / ⌥⌘W / ⌥⌘R 不切换选项(见
  `hotkey-menu-suppression`);菜单关闭后照常。
- 右键的行成为活动行(VSCode 同);无结果时右键不弹菜单。结果树不支持多选,各项只作用于该行。
- 复制格式(VSCode `searchActionsCopy`):匹配 = `行,列: 预览`;文件 = 绝对路径 + 换行 + 各匹配(缩进 2 空格);全部 = 各文件以
  空行分隔;Windows 换行为 `\r\n`。复制路径 = 绝对路径。预览为结果行的预览文本(去行首空白、过长截断;VSCode 用整行)。
- 消除(Dismiss,zh 译法同 VSCode 中文语言包):文件行移除该文件全部结果;匹配行只移除该匹配,文件不剩匹配则一起移除;计数 / 状态行随之更新;活动行移到下一个同类行
  (VSCode `getElementToFocusAfterRemoved`:消除匹配 → 下一个匹配,跨到后面的文件时取它的第一个匹配、折叠着的展开;消除文件 → 下一个
  文件行;后面没有则同类的最后一个。第 91 轮前按原下标取下一行:消到文件末尾时落在下一个文件行上,再消除就移除整个文件),焦点留在结果树。
- 排除 / 包含此文件类型(VSCode `modifySearchFileTypePattern`):`a.test.ts` → `*.test.ts`(无扩展名用文件名);追加到排除 / 包含框
  (已有其它 glob 以 `, ` 连接;已含同一 glob 不动),展开详情并立即重搜。
- 未做:替换 / 全部替换(本视图无替换)、文件夹行项(限制搜索到文件夹 / 排除文件夹 / 递归展开;结果不按文件夹分组)、在资源管理器
  视图中显示(资源管理器树无外部定位入口)。

## 设置项(`setting-context-menu.spec.tsx`,VSCode `settingsTree` settingActions)

- 项:重置设置 ─ 复制设置 ID / 将设置复制为 JSON(`"id": 当前生效值`,`JSON.stringify(value, undefined, '  ')`)。
- 「重置设置」未覆盖时置灰(VSCode 此项常驻可用、未配置时无效果);执行同行内 ↺ 按钮(回默认值,焦点移到本行控件)。
- 行上的「更多操作」按钮(VSCode 齿轮,design `IconButton`):在标题 / id 徽标之后,悬停 / 行内有焦点 / 菜单打开时显示
  (`opacity`,占位不跳动);可 Tab 聚焦;读屏名「{设置标题} 的更多操作」(三语),`aria-haspopup="menu"`,提示「更多操作…」;
  点击在按钮处打开同一菜单。
- 行内输入框(文本 / 数字)里右键 / Shift+F10 不接管,留给原生剪切 / 复制 / 粘贴菜单(`edit-context-menu`)。
- 未做:复制设置为 URL(无 URL 协议入口)、应用到所有配置文件 / 同步设置(无配置文件 / 设置同步)。

## 快捷键页(`keybinding-context-menu.spec.tsx`,VSCode `keybindingsEditor` onContextMenu)

- 项:复制 / 复制命令 ID / 复制命令标题 ─ 更改快捷键…(未绑定时为「添加快捷键…」)─ 删除快捷键 / 重置快捷键 ─ 显示相同的快捷键。
- 复制 = `{ "key": …, "command": … }`(两空格缩进;key 为 keybindings.json 写法(VSCode `UserSettingsLabelProvider`):修饰键按
  ctrl / shift / alt / meta 序,meta 在 mac 写 `cmd`、Windows `win`、Linux `meta`,主键小写(方向键写 `up` / `down` / `left` / `right`、Pause 写 `pausebreak`、IntlBackslash / IntlRo 写 `oem_102` / `abnt_c1`、IntlYen 写扫描码 `[IntlYen]`,VSCode usUserSettingsLabel 及其 keyCodeStr 回退;此前写 `arrowup`,粘进 VSCode 不被识别);未绑定为空串;无和弦);命令标题为当前语言。
- 置灰:未绑定 → 删除 / 显示相同;未覆盖 → 重置;保留键命令(转到文件… / 显示所有命令)→ 更改 / 删除(不可改)。
- 更改 / 添加 → 打开录键弹窗(菜单先关闭、焦点回行内再打开,弹窗拿到初始焦点);删除 = 显式解绑(同录键弹窗清空);重置 = 回默认
  (同行内 ↺,焦点移到本行编辑按钮);显示相同 = 搜索框填入引号精确查询(如 `"ctrl+s"`),只列修饰键集合相同的命令。
- 未做:已绑定时的「添加快捷键…」(一个命令只存一条覆盖,不能再加一条)、更改 When 表达式(无 when 条件)。
- `search-menu-stale-row.spec.tsx`(边界审计第 203 轮):搜索匹配行的右键菜单开着时结果重算 / 被新一轮搜索换掉 → 「移除」按匹配身份定位,
  右键的那个已不在则什么都不移除(此前按序号移除了别的匹配)。
- `search-menu-stale-file-row.spec.tsx`(边界审计第 218 轮):搜索文件行(及匹配行)的右键菜单开着时新一轮搜索换掉了结果 →「移除」不动新结果
  (菜单记下打开时的搜索轮次;此前文件行只按路径定位,把新结果里同一文件整个移除)。
