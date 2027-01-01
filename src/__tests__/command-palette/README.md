# command-palette(⌘P 浮层 / 模糊搜索 / 键盘导航)

行为契约:**全局 ⌘P 打开 design Modal,Input 输入模糊搜索 CommandRegistry 中的所有命令,
↑↓ 切换选中,Enter 执行,Esc 关闭。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/command-palette/fuzzy.ts` | 纯函数:`fuzzyScore` / `fuzzyFilter` |
| `src/plugins/command-palette/word-filter.ts` | 纯函数:`matchesWordFilter`(连续子串 / 按词首;决定最近命令能否提前) |
| `src/plugins/command-palette/store.ts` | Zustand store:isOpen / query / selectedIndex |
| `src/plugins/command-palette/CommandPalette.tsx` | UI 组件,挂在 App 顶层 |
| `src/plugins/command-palette/useCommandPaletteHotkey.ts` | ⌘P 全局 hook |

## 关键行为

### fuzzy 搜索

- `fuzzyScore(query, target)`:子序列匹配,返回 number|null
  - null = 不匹配(query 字符在 target 中没按序出现)
  - 0 = query 为空(全匹配)
  - 越高越优:首字母 / 词边界(. _ - space 后)+10,普通匹配 +1,连续匹配 +5
  - 大小写不敏感
- `fuzzyFilter(items, query, getStrLower)`:按 score 降序返候选(getStrLower 返回预小写的 target)
- 命令面板(`searchDisplayCommands`):子序列没命中、而 VSCode WORD_FILTER(`matchesWordFilter`,各分隔符等价)命中的命令补在
  子序列命中之后:`file-save` / `file  save` / `file.save` 命中「File: Save」(本地化名与英文原名都判),按词命中的下标高亮(`wordFilterIndices`)。
- `fuzzyMatchIndices(query, target)`:命中字符下标(与打分同一贪心子序列,有分 ⇔ 有下标),只供行内高亮,
  不参与过滤排序;不命中 null,空 query `[]`。下标按原文:query / target 小写用 `toLowerSameLength`(逐码元对齐,'İ' → 'i');
  调用方传入的整串 toLowerCase 预小写遇 'İ' 变长时重算(此前返回 null:命令不高亮、大纲过滤把命中的标题滤掉)。
  `fuzzyScore` / `fuzzyFilter` 的 query 同一口径('İ' 查询对整串或逐码元预小写的 target 都能命中)

### store

- `isOpen` / `query` / `selectedIndex` 字段
- `open()` 重置 query='' selectedIndex=0
- `close()` 清空
- `setQuery(q)` 同时把 selectedIndex 复位 0
- `moveSelection(delta, max)` 循环移动(下到底跳头,上到头跳尾)

### CommandPalette UI

- 用 design `Modal` + `Input size='sm'`
- `commands` prop 来自 `app.commands.getAll()`(组件外订阅)
- 匹配源与行显示一致:`分类: 标题`(VSCode commandsQuickAccess label `{0}: {1}`;无分类只有标题),照显示输入
  「Preferences: Open Settings」/「Preferences:」/「首选项: 打开」都能命中;不带冒号的「Preferences Open」照样命中
- 按 fuzzy 排序后渲染列表;命中项(本地化 / 英文原名)里最近执行过的(recent,最新在前)排在最前,其余保持 fuzzy 顺序
  (VSCode 过滤后排序:`commandsHistory.peek` 有值的在前、越近越前);只靠搜索关键词命中的项不受历史影响,总在最后(同 VSCode
  tf-idf 相似命令)
- 提前只给真命中:本地化或英文原名匹配源是 query 的连续子串,或按词首命中(「gp」/「pul」→ Git: Pull,「fsa」→ File: Save All;
  `word-filter.ts` 的 `matchesWordFilter`,移植 VSCode WORD_FILTER = `or(matchesBaseContiguousSubString, matchesWords)`)。
  只是宽松子序列凑出来的弱命中(「save」→ **A**dd Cursor … **ve** **e**)即使最近执行过也不提前,仍按 fuzzy 分数排在后面
  (VSCode 根本不显示这类项)
- 当前选中行 `bg-hover text-fg`,其它 `text-fg-muted`
- 点击 / Enter 执行当前命令:先同步关闭面板(`flushSync(close)`,Modal 卸载清理时同步把焦点还给打开前的元素),再执行命令
  (VSCode Quick Input 先 hide 还焦点再 run;同 Quick Open)—— 切换终端 / 聚焦下一·上一部分 / 显示资源管理器等按焦点判断的命令
  看到的是打开面板前的焦点,结果与按快捷键一致(e2e `palette-focus-dependent-commands`)
- 空 query:命令历史(`MAX_RECENT` = 50,同 VSCode `workbench.commandPalette.history` 默认值)里的命令全部置顶、越近越前;
  当前不可用(precondition 不成立)/ 已注销的跳过、不占名额。其余命令按完整 label「分类: 标题」`localeCompare`,开发者分类
  (`category: 'Developer'`)排在最后(VSCode commandsQuickAccess 排序末段)。有 query 时不做开发者靠后(已登记差异)
- 命中字符高亮(VSCode Quick Input highlights):有 query 时按匹配源「分类: 标题」的命中下标,分类前缀(含冒号)与标题里的命中
  字符各包 `<mark>`(`PICKER_MATCH_CLASS_NAME`:`text-list-highlight` 加粗、背景透明,对比度见 picker-shared,
  强制颜色下划线见 forced-colors-states);只为可见行计算;行文本不变(读屏名称连贯)。只靠英文原名命中的行
  不高亮(显示的本地化标题里没有命中字符;行尾英文名只说明为何命中)
- Esc 由 Modal 内置 close 处理

### 本地化界面可搜英文命令名(VSCode commandAlias)

- 界面语言非 en 时,每条命令另算英文原名(en catalog 里 titleKey / categoryKey 的值;无 key 或 en 无此 key 用
  CommandSpec 的 title / category —— 约定它们是英文 fallback),与本地化文本不同才作别名
- 搜索先按本地化「分类: 标题」fuzzy,再对其余命令按英文「Category: Title」fuzzy(VSCode 别名同为 `${aliasCategory}: ${aliasLabel}`);
  英文命中排在本地化命中之后(最近执行过的仍提到最前,见上);真命中(连续子串 / 按词首)整体排在弱子序列命中之前,不分本地 / 英文(第 86 轮:此前两组内各自划分,zh 下「rw」把
  `Markdown: 切换到…` 排在 Reload Window 前);本地化文本只是弱命中、英文原名真命中的行同样在行尾显示英文名
- 只靠英文命中的行,行尾以 picker 次要色(`pickerRowSecondaryClassName`:常态 text-fg-dim,选中 / 悬停 text-fg-muted,
  对比度见 picker-shared)显示 `Category: Title`;命中本地化文本或 en 界面不显示
- 快捷键设置页搜索同理(`keybindings-tab-content`)

### ⌘P hotkey

- `useCommandPaletteHotkey()` 在 document 上监听 `keydown`
- 平台主修饰键 + Shift + P 时 open + preventDefault:mac 只认 Cmd(Ctrl 留给终端 / 编辑器的
  Control 序列),其它平台只认 Ctrl
- 已 open 时再按 ⇧⌘P → 保持打开、输入不丢(VSCode showCommands 同前缀 `show` 直接返回;见 picker-shared 规则 10)
- 卸载组件 → 清监听

- 面板开着时列表变了(插件注册 / 注销命令、最近使用同步)而查询没变、用户已移动过选中项 → 选中项跟着原来那条命令(同 Quick Open;边界审计第 118 轮。此前按下标记,Enter 执行的是相邻的另一条)。
- `command-palette-dotted-i-word-highlight.spec.tsx`(边界审计第 256 轮):查询含 'İ'、行靠按词命中列出时仍高亮命中字符 —— 查询与目标
  按同一套小写规则对齐(VSCode 列出的行都有高亮)。
- `command-palette-lowercased-dotted-i-query-highlight.spec.tsx`(边界审计第 257 轮):标题含 'İ'、查询是它整串小写后的 'i̇'(i + U+0307)时
  列出的行仍有高亮 —— 高亮与过滤同在整串小写上算,再映射回原文下标。
- `command-palette-dotted-i-query-plain-i-highlight.spec.tsx`(边界审计第 258 轮):标题里有 'İ'、查询的 'İ' 靠逐码元小写对上标题别处的普通 i
  列出 → 整串小写上算不出时退回逐码元对齐的小写,仍有高亮。

- 模糊匹配按码点:查询里的 emoji 只在目标的同一码点命中,不拿一个 emoji 的高位代理加另一个的低位代理拼出用户没输入过的字符(此前「😀」命中 `Insert 😁🈀` 并把两个都高亮)。(边界审计第 385 轮,`command-palette-emoji-query-no-cross-codepoint-match`)
