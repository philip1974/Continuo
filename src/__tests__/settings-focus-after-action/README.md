# settings-focus-after-action

设置 / 快捷键 / 插件 / 市场页的操作完成后,键盘焦点留在有意义的位置,不掉到 `<body>`(WAI-ARIA APG:被操作的元素
消失或变为不可用时,把焦点移到逻辑上最近的元素):

- 设置项「恢复默认」:重置后按钮变为不可用 / 不可见 → 焦点移到同一行的编辑控件(开关 / 输入框 / 当前选中的分段项)。
- 快捷键「恢复默认」:同上 → 焦点移到同一行的「编辑快捷键」按钮;该行被搜索过滤掉时回到搜索框。
- 快捷键「删除快捷键」(右键)、录键弹窗保存(编辑按钮 / 右键「更改 / 添加快捷键…」打开,含 Backspace 解绑后保存)、
  弹窗「恢复默认」、弹窗里点冲突项(按该键过滤列表):同一兜底 —— 行还在 → 同行「编辑快捷键」按钮;按快捷键过滤时行随键变化
  被滤掉 → 搜索框(VSCode keybindingsEditor 改完 `this.focus()`:有当前条目选中它,否则聚焦搜索框)。
- 卸载插件:确认并成功后 → 焦点移到原位置的下一行(没有则上一行)的「卸载」按钮,列表空了则移到「用户插件」标题;
  同时经常驻播报区(polite,见 `result-message`)播报「已卸载 {name}」。
- 「受信任的域」移除一项:该项连同获焦的移除按钮消失 → 焦点移到原位置的下一项(没有则上一项)的移除按钮,用户项清空则移到
  添加输入框(VSCode settingsWidgets `renderList` 重绘后焦点交给选中行;Continuo 行本身不可聚焦,交给行内按钮)。等该项真正
  离开列表(写回应答与 main 广播谁先到都行)再移;其间焦点已被移到列表外(如去输入框打字)则不抢;写回失败该项仍在,焦点不动。
  测试见 `external-link-trusted-domains/trusted-domains-settings.spec.tsx` 与 e2e `settings-scroll-reset-list-focus.spec.ts`。
  设置面板其它列表型控件:无(数组类设置只有这一项自定义行;快捷键删除见上)。
- 市场卡片「安装 / 更新」:进行中用 `aria-disabled`(不用原生 `disabled`,按钮保持可聚焦,焦点不丢),重复点击不会重复触发;
  安装成功后同一按钮变为「已安装」(同样 `aria-disabled`),焦点仍在它上面。design `Button` 为 `aria-disabled="true"`
  提供与 `:disabled` 相同的视觉(半透明、禁止光标、无 hover 态)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/settings/SettingItemRow.tsx` | 重置后聚焦本行控件 |
| `src/plugins/settings/KeybindingsTabContent.tsx` | 重置后聚焦本行编辑按钮 |
| `src/plugins/settings/PluginsTabContent.tsx` | 卸载后焦点 + 成功播报 |
| `src/plugins/settings/TrustedDomainsSettingRow.tsx` | 移除受信任的域后焦点 |
| `src/marketplace/MarketplaceTab.tsx` | 卡片按钮 aria-disabled |
| `src/design/Button.css` | aria-disabled 视觉 |
| `src/design/IconButton.css` | aria-disabled 视觉(同 Button;用于管理工作区信任「删除路径」,焦点规则见 `workspace-trust`) |
