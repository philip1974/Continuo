# dock 不产生浮动组

dockview 默认开启浮动组:tab 上 **Shift + 按下**,或组标题栏空白处(void container)Shift + 按下,会把面板 / 整组
弹成悬浮在 dock 上方的浮动窗口(`.dv-resize-container`)。VSCode 编辑器 tab 的 Shift + 单击只激活该 tab,从不浮动;
Continuo 也没有任何有意创建浮动组的入口(代码里没有 `addFloatingGroup` 调用,只在布局剥离 / 组排序等处兼容旧布局里
已存在的浮动组)。

行为契约(`dock-no-floating-groups.spec.tsx`):

1. DockShell 给 dockview 传 `disableFloatingGroups`。
2. 用同样的选项驱动真实 dockview:Shift + 按下非活动 tab → 不出现 `.dv-resize-container`,面板仍在原组,该 tab 被激活
   (与普通单击相同)。
3. Shift + 按下组标题栏空白处 → 不出现浮动组,组仍在网格里。

不变:旧布局(`explorer.json`)里已持久化的浮动组照常由 `fromJSON` 恢复(dockview 的恢复路径不看该选项),
「重置布局」把它们收回网格。
