# 快捷键主键:⌥ / ⇧ 组合按物理键取主键,Space / 小键盘用 VSCode 键名(录制与匹配同源)

行为契约:**mac 上按 ⌥K、⌥E、⇧1 等组合,录到的是「alt+k」「alt+e」「shift+1」,而不是键盘布局变形后的字符
(˚ / Dead / !);录制与命令触发用同一个「事件 → 主键」函数,录到什么就按什么触发。**

## 背景

此前录制(`KeybindingCaptureModal.eventToCombo`)与匹配(`useCommandHotkeys`)都直接取 `e.key`:

- mac ⌥K 的 `e.key` 是 `˚` → 录成「⌥˚」;⌥E / ⌥U / ⌥N 是死键,`e.key` 都是 `Dead` → 全部录成 `alt+dead` 互相冲突。
- ⇧1 的 `e.key` 是 `!` → 显示「⇧!」;⇧⌘= 的 `e.key` 是 `+` → 主键是分隔符,根本录不了。
- 插件 / 手写的 `mod+alt+l` 在 mac 上永远不触发(⌥⌘L 的 `e.key` 是 `¬`)。

## 行为(对齐 VSCode:keybinding 记基础键 + 修饰键,`shift+/` 而非 `?`)

共享函数 `eventHotkeyKey(e)`(`src/plugins/command-palette/event-hotkey-key.ts`):

| 情形 | 主键来源 |
|---|---|
| 命名键(Enter / ArrowUp / F6 …) | `e.key` 小写 |
| `e.key` 为 ASCII 字母 | `e.key` 小写(非 US 布局下字母键按布局字符,不回归) |
| `e.key` 为 `Dead` / `Unidentified` / `Process`(中日韩输入法开着) | `e.code` 推出(US 布局:KeyK→k、Digit1→1、Minus→-、BracketLeft→[ …);`e.code` 认不出时录制不录(不录成字面的 dead / process) |
| 按着 ⌥(Alt)且 `e.key` 不是 ASCII 字母 | `e.code` 推出 |
| 按着 ⇧ 且 `e.key` 是 ASCII 数字 / 符号 | `e.code` 推出 |
| `e.code` 为 `Digit0`–`Digit9` 且 `e.key` 不是数字(AZERTY 数字行 `& é " ' (`、捷克语 `ě š` …) | `e.code` 推出的数字 |
| `e.code` 为 `KeyA`–`KeyZ` 且 `e.key` 是非拉丁文字的字母(俄语 `ы`、希腊语 `σ`;VSCode missingLatinLettersOverride) | `e.code` 推出的拉丁字母(俄语 Ctrl+ы = ctrl+s;Quick Open / 命令面板的 Ctrl+P 同样生效) |
| 其余(无 ⌥ 的非 ASCII 字符,如德语 ü) | `e.key` 小写(保留布局字符) |

`e.code` 不在 US 映射表(IntlBackslash …)时退回 `e.key` 小写。

### Space 与小键盘(VSCode 键名)

| 情形 | 主键 | 显示 |
|---|---|---|
| 空格(`e.key` 为 `' '`,mac ⌥Space 为 U+00A0) | `space`(别名 `spacebar`) | mac `␣` / 其它 `Space` |
| 小键盘字符键(`e.code` 为 `Numpad0…9` / `NumpadMultiply` / `NumpadAdd` / `NumpadSubtract` / `NumpadDecimal` / `NumpadDivide`) | `numpad0…numpad9` / `numpad_multiply` / `numpad_add` / `numpad_subtract` / `numpad_decimal` / `numpad_divide` | `NumPad1` / `NumPad_Multiply` … |
| NumLock 关闭时小键盘产出的导航键(End / ArrowDown …)、NumpadEnter | 按命名键(`end` / `enter`) | 同命名键 |

- ⌃Space / ⌘Space / ⌥Space 可录、可触发;手写 `ctrl+space` 由 ⌃Space 触发。单独 Space(无修饰)与单独字母一样可录
  (VSCode 录键框可录任意键);运行时焦点在输入框 / 编辑器内时无修饰绑定不拦截(A64),不影响打字。例外:只在编辑器里成立的命令(when 为 editorTextFocus /
  editorFocus / markdownEditorFocus)在编辑器里照常执行 —— 否则改绑到 ⇧Enter / Insert 后哪里都不执行(VSCode 只看 when)。
- 小键盘键与主键盘是**不同的键**(VSCode 同):⌘Numpad1 录成 `mod+numpad1`,不触发 `mod+1`;⇧⌘ 小键盘 `*` 录成
  `mod+shift+numpad_multiply`,不做上档归一,不与 ⇧⌘8 冲突。小键盘键不走旧 `e.key` 兜底。

### 数字行不出数字的布局(AZERTY 等):按物理数字录制与匹配

- AZERTY ⌃&(`{key:'&', code:'Digit1', ctrlKey}`)录成 `ctrl+1`,触发「打开第 1 个编辑器」;⌘é 为 `mod+2`;Win/Linux
  Ctrl+& 为 `mod+1`(聚焦第 1 组)。同 VSCode:`macLinuxKeyboardMapper` 把剩余的物理 Digit1–0 无条件注册为数字键码
  (「Handle all left-over available digits」),Windows 按虚拟键码本就是数字。
- 旧版按 `e.key` 录下的 `ctrl+&` 等仍按旧 `e.key` 兜底触发;同一按键物理数字绑定优先(Win/Linux 法语布局 Ctrl+-
  在物理 6 上,两者都是默认键 / 都是用户覆盖时归 `mod+6`,同 VSCode Windows 虚拟键码)。
- 同一数字行按键既命中物理写法(`mod+1`)又命中旧写法(`mod+&`)时按「用户覆盖压过默认」裁决(第 322 轮;VSCode 把
  `cmd+&` 解析到 Digit1,同一键单表裁决用户条目在前):旧版 AZERTY 上录下的用户覆盖 `mod+&` 压过默认「聚焦第 1 组」
  `mod+1`;物理写法是用户覆盖时照旧物理优先。只限数字行(`Digit0`–`Digit9`):旧 `alt+dead` 等死键不对应唯一物理键,
  用户覆盖也不压过新写法 `alt+u`。
- US 布局不变(数字键 `e.key` 本就是数字;⇧1 仍按上表 ⇧ 规则为 `shift+1`);小键盘不受影响。

### 非 US 布局:⇧ 打出的符号按符号本身匹配(仅匹配,录制不变)

- 德语 / 瑞士德语 ⇧⌘7、法语 ⇧⌘.(`e.key` 为 `/`)触发 `mod+/`(切换行注释),同 VSCode mac_de_ch 把 `CtrlCmd+/` 解析为
  ⇧⌘7(`macLinuxKeyboardMapper.test.ts`)。条件:按着 ⇧、未按 ⌥,`e.key` 是 ASCII 符号(非字母 / 数字),`e.code` 在 US
  映射表内,且 `e.key` 既不是 `e.code` 的 US 基础字符,也不是其 US 上档字符(US 布局 ⇧⌘/ 的 `?` 不触发 `mod+/`,也不触发
  `mod+?`)。
- 优先级:先按物理键(`mod+shift+7`)、再按旧 `e.key` 兜底,都无命中才试「去掉 ⇧ + `e.key`」;该候选也无绑定时不消费按键。
- 录制仍记物理键(德语 ⇧⌘7 录成 `mod+shift+7`);键位提示仍显示 `⌘/`(不读系统布局)。

### 兼容:已存的旧写法照常生效

- 修饰键含 `shift` 时,US 上档符号主键归一到基础键:`mod+shift+?` ≡ `mod+shift+/`、`shift+!` ≡ `shift+1`、
  `mod+shift+=` 由 ⇧⌘= 触发(运行时匹配、冲突检测、保留键判定同一归一)。
- 旧版录下的布局变形字符(`alt+˚`、`alt+dead`)仍按 `e.key` 兜底匹配;同一按键先按新主键找命令,找不到才兜底,
  新录的 `alt+u` 不会被旧 `alt+dead` 抢走。

### 不受影响

- 终端 / 编辑器内部按键:只改「命令热键」的主键判定,终端与编辑器本身的键处理不变。

## 取舍

- 数字行旧写法(`mod+&`)与物理写法(`mod+1`)是否同一键取决于当前键盘布局(`&` 在 AZERTY 是物理 1、在 US 是 ⇧7),冲突
  计算(`selectShadowedBindings` / `isHotkeyShadowed` / `selectHotkeyWinners`)是静态的、不读系统布局,故两者不算同一键:
  设置页 / 命令面板 / 录键弹窗对这种组合不标注冲突,默认 `mod+1` 照旧显示 ⌘1(US 布局下 ⌘1 确实仍由它响应)。只在按键
  匹配时(此时有 `e.code`)按同一物理键裁决用户覆盖优先。VSCode 按系统布局表解析后静态判冲突,刻意差异。

- 小键盘区分后,旧版把 ⌘Numpad1 录成的 `mod+1` 只由主键盘 ⌘1 触发(内置默认键里没有数字 / 小键盘键,不受影响);
  想用小键盘的需重新录制。旧版录下的 `mod+shift+*` 仍按 ⇧⌘8 处理(上档归一不变)。

- 物理键映射只内置 US 布局(与 VSCode 回退表一致);非 US 布局下 ⌥ + 字母键取物理键(VSCode 用系统布局表给出布局字符,
  本实现不读系统布局)。无 ⌥ 的字母 / 非 ASCII 字符仍用 `e.key`,故非 US 布局的普通组合不回归。

- 非 US 布局只补了「⇧ 打出的 ASCII 符号 → 无 ⇧ + 该符号」一条候选;须按 ⌥ 才打出的符号(德语 ⌥⌘8 → `[` 对应 `mod+[`、
  ⌥⌘6 → `]`)仍不支持(与上条 ⌥ 取舍一致,VSCode 按布局表解析为 ⌥⌘8 等);⇧ 打出、恰为 US 上档字符的符号(瑞士德语
  ⇧⌘' → `?`)也不映射成 `mod+shift+/`。

- US 布局没有的物理键(ISO 键盘 Z 左边的 IntlBackslash、JIS 的 IntlRo / IntlYen)须按物理键取时(⇧ / ⌥ / 死键)录成扫描码名
  `intlbackslash` / `intlro` / `intlyen`(VSCode `[IntlBackslash]`),显示为 IntlBackslash 等。此前录下上档符号(德语 ⇧⌘< →
  `mod+shift+>`),又被上档归一成 `.`:按原键不触发,反被 ⇧⌘. 触发。无修饰变形时仍按 `e.key`(德语 ⌘< → `mod+<`)。
  这类键没有 Electron accelerator,菜单项不显示键位。
- 不按 ⇧ 打出的 `+`(德语 / 瑞士 / 西班牙 / 意大利 / 北欧布局主键盘的 + 键,物理 BracketRight)取 `=`(按着 Alt 同样，此前 Alt++ 录成 `alt+]`);数字行打出的 `+`(捷克 / 斯洛伐克布局 Digit1)是数字键 1,不归一(Ctrl / Alt + 该键是 `mod+1` / `alt+1`):`+` 是快捷键串的分隔符写不出,
  此前录不进(录键框毫无反应)、Windows Ctrl++ 不放大。同 VSCode Windows 虚拟键码(VK_OEM_PLUS = KeyCode.Equal);不取物理键 `]`
  (mac ⌘+ 会变成缩进)。
