# KeybindingsTabContent(快捷键参考表 SettingTab)

行为契约:**列出 commands registry 中的全部命令(对齐 VSCode 键盘快捷方式编辑器;无快捷键的显示「未绑定」,可直接录键),
按 category 分组(空 category → 「其他」)。展示 title / id chip / hotkey KeyCap,
点击编辑 → 弹 KeybindingCaptureModal,onSave → store.setHotkey,onReset → store.reset。
搜索框过滤 title/category/id/hotkey。无匹配 → 空状态文案;一条都没注册 → 「暂无命令」。**

## 符号写法搜索与录制按键(第 56 轮)

- 按快捷键搜索(VSCode KeybindingItemMatches:按 `+` / 空格拆词,修饰键词逐个比对、无序):`+` 分隔的修饰键名或紧贴的 mac
  修饰键符号都认 —— `⌘⇧P` ≡ `⇧⌘P` ≡ `cmd+shift+p`;主键可写键帽符号(`⇥ ↵ ⎋ ␣ ⌫ ⌦ ↑ ↓ ← → ⇞ ⇟`),`⌃Tab` ≡ `⌃⇥` ≡ `ctrl+tab`;
  非 mac 键帽名 `Windows` / `Super`(及旧写法 `Win`)认作 cmd。两个以上修饰键、还没写主键(`shift+cmd`、`⌘⇧`、`shift cmd`)→ 只比修饰键,
  列出带这些修饰键的全部绑定(与书写顺序无关,按 shift+cmd+s 的顺序键入时列表不中途清空);单个修饰键 / 前缀不是修饰键 → 仍按文本搜索
- 录制按键(VSCode 「Record Keys」切换 + `keybindings.editor.recordSearchKeys`,mac ⌥⌘K / 其它 Alt+K,搜索框聚焦时):
  搜索框右侧 `aria-pressed` 切换按钮(点击后焦点回搜索框),录制中显示「正在录制按键」徽标、占位改「正在录制按键。按 Esc 退出」;
  按下的组合写成引号精确查询(VSCode quoteRecordedKeys,如 `"cmd+shift+p"`)并 preventDefault + stopPropagation(不触发命令 /
  命令面板);单独修饰键不改查询;键入 / 粘贴文字不进框;无修饰 Esc 退出录制、保留查询(VSCode `equals(KeyCode.Escape)`;
  带修饰的 Esc —— ⌥Esc、⇧Esc 等 —— 照常录成查询,第 188 轮)。录制中搜索框带 `data-recording-keys`:mac 的 ⇧F10 编辑菜单入口
  (文档捕获阶段,先于搜索框)据此让行,⇧F10 只录成 `"shift+f10"`、不弹菜单(第 256 轮)。刻意差异:无修饰 Tab / ⇧Tab 放行做焦点移动


## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/settings/KeybindingsTabContent.tsx` | UI |
| `src/plugins/registries/CommandRegistry.ts` | commands |
| `src/plugins/keybindings/keybindings-store.ts` | overrides |
| `src/plugins/keybindings/KeybindingCaptureModal.tsx` | 编辑 modal(已测) |

## 关键行为

### 列表组成

- 全部命令(含从未注册 hotkey 的);无生效快捷键(无默认 / 显式解绑)显示「未绑定」
- 统计行:「共 N 个命令，M 个已绑定」(M 按生效快捷键计,解绑不算)+「也可用 ⇧⌘P 在命令面板中搜索执行」;
  键帽组 `inline-flex whitespace-nowrap`,窄宽不拆行

### 分组

- spec.category 缺 → 'DEFAULT_GROUP'='其他'
- 同 category 内 title localeCompare 排序
- 不同 category 之间 category localeCompare 排序

### 搜索过滤

- 大小写不敏感,匹配 title / category / id / hotkey
- hotkey 的搜索文本含原始串(mod+t)+ 平台显示形式(mac `⌘T`、其它 `Ctrl+T`)+ mac 修饰键英文名(cmd+t):
  Windows 输 ctrl+t、mac 输 ⌘ / cmd 都能搜到
- 界面语言非 en 时搜索文本另含英文原名(标题 + 分类,与命令面板同源 `englishWithFallback`):zh / ko 下输「open folder」
  能搜到「打开文件夹…」(VSCode 同样可按英文命令名搜)

### 按快捷键搜索(对齐 VSCode KeybindingItemMatches)

- 查询含 `+` 且前几段都是修饰键名(cmd / meta / ⌘、mod、ctrl / control / ⌃、shift / ⇧、alt / opt / option / ⌥)、
  末段是非空主键 → 按快捷键语义比对,不再做子串匹配(`cmd+s` 不再因是 `cmd+shift+e` 的前缀而误中 ⇧⌘E)
- 主键相等(别名 / 上档符号同运行时归一);非引号查询里多字符主键没写完按连续子串(VSCode `matchesKeyCode`:
  `cmd+ent` 命中 ⌘Enter,单字符键、键帽符号(`⌘␣`)与引号查询仍须相等;别名按原词也比 —— `cmd+down` 同时命中 ↓ 与 PageDown);普通查询要求查询的修饰键都在绑定里(`cmd+s` 命中 ⌘S 与 ⇧⌘S),
  引号查询 `"cmd+s"` 要求修饰键集合完全相同(只命中 ⌘S)
- 空格与 `+` 同为段分隔(VSCode splitKeybindingWords 先按空格切词再按 `+` 拆):`cmd s` ≡ `cmd+s`、`cmd shift s` /
  `cmd shift+s` ≡ `cmd+shift+s`、`"cmd s"` 精确;非 mac `ctrl s`。只用空格分隔的查询同时按文本匹配(VSCode 按键与命令名匹配是
  「或」):首词不是修饰键名的(`toggle side`)只按文本,`alt click` 照样命中名字里有这两个词的命令
- 其余查询(含未写完的 `cmd+`、单个词 `cmd`)照旧文本搜索
- 文本搜索:整串是子串,或按空白拆出的每个词都在命令名 / 分类 / id 里(不含快捷键文本;VSCode `KeybindingItemMatches.matches` 整串不中再逐词比对)——
  `explorer show` 命中 Show Explorer,与词序无关;有一个词不中就不命中
- 引号查询(VSCode filterByText 先去首尾引号,completeMatch 只按键位匹配,第 188 轮):无修饰的单键也按键位解析 ——
  `"f5"` 只命中 F5(不连带 ⇧F5)、`"f10"` 只命中 F10;引号里的内容解析不成键位(`"save as"`)→ 按去引号后的文本匹配
  (VSCode 此时无结果;这里退回文本,带引号原串在命令文本里永远找不到)。单个词只在是键名(单个字符、F1–F24、
  小键盘、escape / esc / space / enter / home … 等命名键)时只按键位;其它单词(`"save"`)同时按文本匹配,
  录到的少见键(`"mediaplaypause"`)仍按键位命中(第 189 轮)。开头、结尾的引号各自去掉,两端都有才算精确查询:
  引号查询写到一半(`"cmd+s`、`"save`)按普通查询 `cmd+s` / `save`,不清空列表;只有引号(`"` / `""`)→ 无结果
- 「显示相同的快捷键」(右键菜单)、录键弹窗点冲突项、录制按键写出的查询统一为引号精确查询(`"cmd+s"` 只列 ⌘S,
  不混入 ⇧⌘S / ⌥⌘S;第 188 轮:冲突项此前不加引号)

### 搜索框 Esc(对齐 VSCode)

- 有内容时 Esc 清空搜索并阻止冒泡(外层不会因此关闭 / 失焦);输入法组字中不处理
- 内容为空时不拦截,Esc 交给外层照常处理

### 空态

- 命令数=0 → 「暂无命令」
- query 过滤后空 → 「无匹配命令」
- 空态行只静态显示,不带 role=status / aria-live(与内容同一次提交出现的 live region 多数读屏不播)

### 搜索结果播报(对齐 VSCode keybindingsEditor)

- VSCode `renderKeybindingsEntries` 每次过滤(输入经 `delayedFiltering` 300ms)`accessibilityService.alert`「显示 N 个键绑定」,
  并写进常驻 `aria-live=assertive` 元素
- 这里经 `src/lib/announce.ts` 常驻播报区 assertive 播报:打开时、查询变化后停下 300ms(`KEYBINDINGS_SEARCH_ANNOUNCE_DELAY_MS`)
  播一次「显示 N 个命令」;无结果时播可见空态文案(「无匹配命令」/「暂无命令」,VSCode 播「显示 0 个…」);结果数相同但查询变了也再播
- 刻意差异:只改快捷键 / 注册表变化而播报文案不变时不播(VSCode 重绘即播,同 settings-panel 搜索计数「改值不播」);
  文案不带「按字母顺序 / 按优先级」(无排序切换)

### override 显示

- 行末 reset 按钮:未 override 时宽 invisible 占位、列表窄(`@max-md`)时 hidden 让出宽度;override 中始终可见
- 点 reset → store.reset(cmd.id)
- reset 提示「恢复默认(…)」里的默认快捷键用与 tooltip / 命令面板同一字符串格式化(`formatHotkey`:⇧⌘↵ / Ctrl+Shift+Enter),
  不显示原始串

### 编辑

- 点编辑按钮 → 设 editing,Modal 弹出
- onSave(combo) → store.setHotkey(cmd.id, combo),但(`hotkeyEditOf`):
  - combo 与当前生效键相同(运行时语义,含都未绑定)→ 不写,不标「已修改」(VSCode updateKeybinding `currentKey !== key` 才编辑)
  - 已有用户覆盖且 combo 等于默认键(唯一默认键;无默认键时为解绑)→ 删覆盖 = 恢复默认(同设置页「改回默认值即重置」)。
    刻意差异:多默认键命令(主键 + 附加键)录回主键仍写覆盖 —— 恢复默认会连附加键一起恢复,两者不等价
  - 删掉本命令覆盖后本命令会冲突落败(`selectShadowedBindings`)时录回默认键 → 仍写覆盖:默认键已被另一命令的用户绑定占用,
    或也是另一命令先注册的默认键(分发表用户层在前、同层按注册顺序,`useCommandHotkeys` `buildCompiledBindings`),
    恢复默认后生效命令会换成另一个;同键默认绑定注册在后 → 照常删覆盖
- 录键弹窗的冲突说明(保存后谁响应)按保存实际走的分支(恢复默认 / 不写 / 写覆盖)预测,与 onSave 共用 `hotkeyEditOf`:
  录到当前生效键(不写)而该键由先注册的另一命令的默认绑定响应 → 「「X」先注册且默认也绑定了这个快捷键,保存后仍由「X」响应」
- 右键「删除快捷键」= 以空串走同一判定(无默认键且已加覆盖 → 删覆盖)
- onResetToDefault → store.reset(cmd.id)
- 删除 / 保存 / 弹窗「恢复默认」/ 弹窗冲突项(按该键过滤)之后焦点:见 `settings-focus-after-action`(同行编辑按钮,行被过滤掉时回搜索框)
- 回到设置面板(F6 / ⇧F6、点 dock tab、⇧⌘E / ⇧⌘D 回编辑区,共用 `focusPanelContent`)时快捷键页的焦点落点是快捷键搜索框
  (`data-panel-focus-preferred`,优先于文档顺序在前的「搜索设置」框;第 271 轮,VSCode `keybindingsEditor.ts` focus() 聚焦其
  搜索框)—— 此前落到「搜索设置」,键入即切成设置搜索结果、离开快捷键页。刻意差异:VSCode 有选中条目时 focus() 选中该条目,
  这里总是搜索框(行没有持久的选中态)。e2e:`tests/e2e/keybindings-tab.spec.ts`「快捷键搜索框获焦 → F6 → ⇧F6 …」

### hotkey 渲染

- effective(override 优先)有 → KeyCap 切片
- 无(unbind)→ 「未绑定」
- `keybinding-edit-after-command-reregister.spec.tsx`(边界审计第 221 轮):录键弹窗开着时命令以同 id 原地重注册(默认键变了)→ 显示与保存按此刻
  registry 里的命令(此前用打开时捕获的旧对象,按旧默认键判「与生效键相同」不写覆盖)。
- `keybindings-search-pause-label.spec.ts`(边界审计第 265 轮):带修饰键的 Pause 绑定照列表显示名 / 「复制」的写法(`⇧⌘PauseBreak`、
  `shift+cmd+pausebreak`)也能搜到 —— 显示名与键名不同的命名键按显示名映射回键名(VSCode 按 ariaLabel 比对)。
- `keybindings-search-pause-label-partial.spec.ts`(边界审计第 266 轮):照显示名写到一半(`⇧⌘PauseB`、`Break`)也按连续子串命中 Pause
  绑定(VSCode 拿查询词比 ariaLabel)。
