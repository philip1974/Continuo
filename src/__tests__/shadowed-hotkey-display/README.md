# shadowed-hotkey-display(冲突落败的快捷键不在界面提示里显示)

行为契约:**两条命令生效键位相同(同一签名:修饰键 + 主键别名归一)时,分发表里先出现的那条胜出、按下只执行它
(`buildCompiledBindings` 顺序:用户 override 层先于默认层,同层按注册顺序;设置页对落败行标「冲突」,
`selectShadowedBindings`)。落败命令的键位在界面提示里一律不显示 —— 显示了按下也不会执行这条命令。**

与保留键(⌘P / ⌘⇧P)上的绑定同一口径(见 `reserved-command-hotkeys`:未生效的绑定不显示)。VSCode 的命令面板按
`lookupPrimaryKeybinding` 显示键位、不看冲突,但其键位冲突多由 `when` 上下文区分、各自仍可生效;本项目无 `when`,
落败键按下绝不执行该命令,显示它只会误导,故不显示(设置页仍显示键位并标「冲突」,供用户改键)。

## 行为

- **命令面板**行尾:落败命令不显示键位;胜出命令照常显示。例:插件命令默认 `mod+b` 与核心「切换资源管理器侧栏」
  `mod+b` 冲突(核心先注册、同为默认层)→ 插件命令行不显示 ⌘B,侧栏命令显示 ⌘B。
- **tooltip / 菜单项键位**(`src/lib/hotkey-label.ts`:活动栏、编辑器 tab 右键菜单、组「更多操作」菜单):同样不显示落败
  键位。例:用户把插件命令改绑到 `mod+shift+e`(用户层胜出)→ 活动栏「隐藏 / 显示资源管理器」tooltip 不再带 (⇧⌘E)。
- **提示文案里的保存键**(`saveHotkeyLabel`,「按 {hotkey} 选择覆盖」等)、**欢迎页「打开文件夹」键位**:落败 → 退回命令
  标题 / 不显示。
- 冲突解除(改键 / 插件命令注销)后恢复显示;面板与活动栏订阅命令注册表与快捷键 override,随之重算。
- **主键落败、附加默认键仍生效**(多默认键命令,见 `command-secondary-hotkeys`):命令面板 / tooltip / 菜单 / 欢迎页 /
  保存键提示改显示第一个未落败的附加默认键(同 VSCode:被覆盖的条目移除后 `lookupPrimaryKeybinding` 返回剩下的那条);
  都落败 → 不显示。例:别的命令录成 ⌘= →「放大」显示 ⇧⌘=。共用 `displayedCommandHotkey`(`src/lib/hotkey-label.ts`)。

## Modules

| File | Role |
|---|---|
| `src/plugins/command-palette/useCommandHotkeys.ts` | `selectShadowedBindings`(与分发同表)、`isHotkeyShadowed`(按命令快照 / 平台 / overrides 缓存) |
| `src/plugins/command-palette/CommandPalette.tsx` | `buildDisplayCommands`:落败命令 `hotkeyParts` 为空(或附加默认键) |
| `src/lib/hotkey-label.ts` | `displayedCommandHotkey`(各处共用);`commandHotkeyText` / `useCommandHotkeyText` / `useRegisteredCommandHotkeyText`:落败 → undefined |
| `src/shell/menu-commands.ts` | `menuKeybindings`:菜单键位 |
| `src/panels/Editor/editor-commands.ts` | `saveHotkeyLabel` |
| `src/panels/Editor/EditorWelcome.tsx` | 欢迎页动作键位 |

## Specs

- `shadowed-hotkey-display.spec.tsx`
