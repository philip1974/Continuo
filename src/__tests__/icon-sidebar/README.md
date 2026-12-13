# IconSidebar(48px 竖向 Activity Bar)

行为契约:**顶部 Explorer toggle(active=sidebarOpen,侧栏显示时点击 → toggleSidebar 隐藏;隐藏时点击 → 执行
`workbench.view.explorer` 显示并聚焦资源管理器,见 `entry-discoverability` 第 4 条)+ ribbon
插件贡献按钮(有时显示分隔线);底部只有 Settings 齿轮(点击 → toggleSettingsPanel);产品无账户体系,不渲染账户头像 chip。
Marketplace 可用更新数(`useAvailableUpdates()`:已安装列表 × 远端版本现算)> 0 时,Settings 角标红圈显数(>9 显「9+」)。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/shell/IconSidebar.tsx` | UI |
| `src/stores/layout-ui.store.ts` | sidebarOpen / toggleSidebar |
| `src/marketplace/update-store.ts` | useAvailableUpdates(可用更新数) |
| `src/plugins/registries/RibbonRegistry.ts` | ribbon 贡献 |

## 关键行为

### Explorer toggle

- sidebarOpen=true → button.active=true,title='隐藏 Explorer'
- sidebarOpen=false → active=false,title='显示 Explorer'
- 侧栏显示时点击 → toggleSidebar()(隐藏);隐藏时点击 → `workbench.view.explorer`(显示侧栏 + 焦点进资源管理器)

### Ribbon

- coApp.ribbon.getAll()=[] → 不渲染分隔线
- 多 ribbon → 顶部分隔线 + 每个 NavRailButton(title 来自 spec.title)
- 点击 → spec.onClick()
- subscribe → 后注册立即出现
- 插件热重载(停用 → 重新激活)期间 ribbon 按钮卸载重挂时,焦点若停在该按钮上(同设置页签,见 `plugin-settings-section`;
  共享 `src/lib/use-refocus-remounted-item.ts`;e2e `plugin-hot-reload-focus`):
  - 同 id 的按钮重新出现 → 焦点交回新按钮;
  - 暂时 / 永久消失 → 焦点先回落到活动栏的 Tab 停靠点(roving tabindex=0,F6 进活动栏的落点),之后同 id 按钮重新出现且焦点
    仍停在回落位置时再交回;
  - 焦点已被移到别处(含回落后用户移走)时不抢。

### Settings

- 点击 → toggleSettingsPanel()(toggle 语义 + sidebar 副作用由 `settings-toggle` 主题持有)

### 矮窗口溢出(第 170 轮 B2)

- VSCode 活动栏底部全局操作始终可见(上半部分溢出收进「…」)。这里不做溢出菜单:上半部分(内置导航 + ribbon)`min-h-0` 纵向
  滚动、隐藏滚动条(roving 聚焦时浏览器滚入视图),图标不收缩;底部 Settings 区不收缩,最小窗口(400×270)+ 多个 ribbon 时齿轮
  仍在活动栏内可点(e2e `window-min-size-layout`)
- 滚动区上下各有 4px 内边距给焦点描边;只向上借 4px(`-mt-1`,正常高度图标位置不变),下方留 4px 外边距(`mb-1`):溢出时裁剪框
  不伸进底部设置区(框底 ≤ 齿轮顶 − 4),滚到底时最后一个图标与齿轮之间仍有间距(第 171 轮 A1)

### updateCount 角标

- =0 → 不渲染角标
- 1-9 → 渲染角标显数字
- ≥10 → 渲染「9+」
- 角标不接指针(`pointer-events-none`),不挂 title;更新描述拼进齿轮悬停提示「设置 (⌘,) - N 个插件可更新」(VSCode
  `compositeBarActions` `computeTitle`「名称 (键位) - 角标描述」),无更新时只有「设置 (⌘,)」;角标 aria-label 经
  `aria-describedby` 作齿轮的可访问描述

### 无账户 chip

- 底部分组只含 Settings 入口,不显示虚构账户头像('CD')或订阅档位 tooltip
