# format-hotkey(命令 hotkey 显示格式化)

行为契约:**把 raw hotkey 字面(`mod+,` / `mod+shift+h`)格式化为
platform-aware 的展示串**。

- mac:Unicode 符号紧凑形式 `⌘,` / `⇧⌘H` / `⇧⌥⌘K`
- others:文字 `+` 分隔 `Ctrl+,` / `Ctrl+Shift+H` / `Ctrl+Shift+Alt+K`

> 注意:本 topic 只管**显示**;命令的 hotkey 注册值仍是 `mod+x` 形态由
> useCommandHotkeys 内 matchesHotkey 解析(那一层不动,跨平台同 raw)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/command-palette/format-hotkey.ts` | formatHotkey(raw, platform) + detectPlatform() |

需 export 的形态:

```ts
export type Platform = 'mac' | 'other';

export function formatHotkey(raw: string, platform: Platform): string;
export function detectPlatform(): Platform;
```

## 关键行为

### 修饰键映射

| raw | mac | other |
|---|---|---|
| `mod` | `⌘` | `Ctrl` |
| `shift` | `⇧` | `Shift` |
| `alt` / `option` | `⌥` | `Alt` |
| `ctrl` | `⌃` | `Ctrl` |

### 特殊键名

| raw | mac | other |
|---|---|---|
| `enter` / `return` | `↵` | `Enter` |
| `escape` / `esc` | `⎋` | `Esc` |
| `space` | `␣` | `Space` |
| `tab` | `⇥` | `Tab` |
| `backspace` | `⌫` | `Backspace` |
| `delete` / `del` | `⌦` | `Del` |
| `up` | `↑` | `↑` |
| `down` | `↓` | `↓` |
| `left` | `←` | `←` |
| `right` | `→` | `→` |
| `pageup` / `pagedown` | `⇞` / `⇟` | `PageUp` / `PageDown` |

其余命名键两平台同,照 VSCode KeyCodeUtils 的 UI 标签(不全大写):`home` → `Home`、`end` → `End`、`insert` → `Insert`、
`capslock` → `CapsLock`、`contextmenu` → `ContextMenu`、`pause` → `PauseBreak`、`printscreen` → `PrintScreen`、
`scrolllock` → `ScrollLock`、`numlock` → `NumLock`(`⌘Home` / `Ctrl+End`)。

### 一般字面

字母 a–z → 大写(`a` → `A`,`h` → `H`)。
数字 / 符号(`,` `.` `/` 等)与其它单字符(`ß` / `ö` / `é` 等非 ASCII 字母)原样保留 —— VSCode
`macLinuxKeyboardMapper.ts` 同样只把 a–z 转大写;`'ß'.toUpperCase()` 是 `SS`,会像两个键。

### 拼接规则

- mac:无分隔符紧贴 `⇧⌘H`
- other:`+` 分隔 `Ctrl+Shift+H`

### 修饰键固定顺序(与注册段序无关)

- 各平台同为 Ctrl Shift Alt Meta(VSCode `keybindingLabels.ts` `_simpleAsString`「Ctrl-Shift-Alt-Meta」)
- mac:`⌃⇧⌥⌘` —— `shift+mod+enter` 与 `mod+shift+enter` 都显示 `⇧⌘↵`;`alt+shift+f` 显示 `⇧⌥F`
  (macOS 原生菜单的加速键由系统按 ⌃⌥⇧⌘ 绘制,不经本模块)
- other:`Ctrl+Shift+Alt+<Meta>` —— `alt+shift+f` 显示 `Shift+Alt+F`;Meta 键名同 VSCode `keybindingLabels.ts`
  `UILabelProvider`:Windows 宿主(userAgent 含 `Windows`)`Windows`,其它(Linux)`Super`
- 同义修饰键去重(other 上 `ctrl+mod+x` → `Ctrl+X`)
- 含未知修饰段(如 `hyper+x`)→ 不猜测,按原段序逐段显示
- `formatHotkey`(字符串)与 `formatHotkeyParts`(键帽)同序;命令面板、快捷键设置页、录键弹窗、tooltip 都经此
- 单键(无修饰)两平台都直接 `Esc` / `↵` / `K`

### 大小写不敏感

- 输入 `Mod+Shift+H` / `MOD+SHIFT+H` / `mod+shift+h` 等价

### 空 / 异常

- 空字符串 → `''`
- 全是分隔符 `+` → `''`
- 未知多字符键名 → uppercase(`f1` → `F1`)

### detectPlatform()

- `navigator.platform` 含 `Mac` → `'mac'`
- 其它(Win / Linux / Unknown) → `'other'`
- jsdom 测试环境(`navigator.platform` 通常空) → `'other'`(不抛)
- 无 `navigator`(SSR) → `'other'`

## 不在本主题验证

- hotkey 真实派发(由 command-hotkeys topic 持有 matchesHotkey)
- CommandPalette UI 渲染(由 command-palette topic 持有,本 topic 只
  保证 formatHotkey 字符串形态)
