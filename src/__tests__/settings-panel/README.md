# settings-panel(设置 Panel · VSCode 同款)

行为契约:**Settings 是 dockview 工作区里的一个普通 panel**(不再是 Modal)。
左侧 tab 导航 + 右侧内容,占满 dockview 分配的空间。订阅 SettingTabRegistry
动态渲染。

> 取代旧 `settings-modal` topic,迁移决策:
>
> 1. 单例 panel — 已存在则聚焦,不存在则新开(VSCode 同款)
> 2. 关闭 panel 后 `activeTabId` 状态保留(下次打开仍在同一 tab)
> 3. Modal 形态彻底删除
> 4. 默认 tab 取首项(priority 升序)

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/settings/store.ts` | useSettingsStore — 仅 `activeTabId` + `setActiveTabId`(无 isOpen / open / close) |
| `src/plugins/settings/SettingsPanel.tsx` | UI:左导航 + 右内容,h-full 占满 |
| `src/core-plugins/SettingsPanelPlugin.ts` | 注册 `settings` panel type + 命令 `settings.toggle`(⌘,);toggle 行为见 `settings-toggle` 主题 |
| `src/shell/dock/dock-api-ref.ts` | `openOrFocusPanel(id, component, title)` helper |

## 关键行为

### SettingsPanel 渲染

- 左侧 nav 列 SettingTabRegistry 中所有 tab(按 priority 升序)
- 右侧 render 当前 active tab 内容
- 无注册 tab → 显示"暂无设置项"空态
- activeTabId 不存在(null / 已被 unregister)→ 兜底取 tabs[0]
- nav button 点击 → setActiveTabId(t.id),右侧内容切换
- nav button 焦点环内嵌(`focus-visible:-outline-offset-1`):满宽按钮在 `overflow-y-auto` 导航里,全局 1px 外偏移轮廓
  左右会被裁(VSCode 设置 TOC 列表行同为内嵌轮廓;同资源管理器行 / 快捷键行)
- 插件运行时 register 新 tab → registry notify → 列表自动更新
- 搜索框(同 VSCode 设置编辑器):有内容时 Esc 清空并 stopPropagation(不冒泡到外层 Esc 处理);
  空时不拦截;输入法组字中的 Esc 不清空
- 搜索支持 `@id:a,b`(VSCode 设置编辑器 `parseQuery` idFilters + `matchesAnyId`):只列这些 id 的设置项,
  `*` 结尾按前缀匹配,不存在的 id 忽略;与其余文字同时生效(其余文字照常子串匹配)
- 其余文字按空白拆词,每个词都须命中(AND,词序无关;VSCode `preferencesSearch` SettingMatches 按空格拆词、要求全部词命中):
  `editor font` / `font editor` 都找到编辑器字号。设置项可带 `keywordsKey`(VSCode 设置 schema 的 `keywords`)提供同义说法,
  只参与搜索:中文「字体大小」找到标题为「字号」的编辑器 / 终端字号
- `@modified`(VSCode parseQuery 的 MODIFIED_SETTING_TAG):只列已修改(有 override)的设置项,可单独用,也可与词、`@id:` 组合;
  按查询变化那一刻的已修改集合过滤 —— 在结果里重置某项后该行不立即消失(VSCode 同:只刷新该行,不重新过滤),改查询后才按新集合
- 内容区滚动(各分类与搜索结果共用一个滚动容器):切换分类、查询改变(进入搜索 / 换词 / 离开搜索)后回到顶部(VSCode
  settingsEditor2:目录切换分类后 `settingsTree.scrollTop = 0`,输入触发的搜索完成后 `onDidFinishSearch` 同样归零);
  点当前分类、规范化后查询不变、同一查询内结果刷新(插件注册设置项、改值)不归零(VSCode 改值走 onConfigUpdate,不归零)。
  刻意差异:离开搜索也归零(VSCode 离开搜索回到整棵设置树,不显式归零;Continuo 回到当前分类页,同切换分类)
- 滚轮经过**已聚焦**的数字框:滚动内容区、不步进数值(第 305 轮;此前 Chromium 默认步进:聚焦「字号」后滚 3 格 13 → 10 并
  提交到所有窗口,聚焦「缩放级别」滚一格全局放大,列表不动)。VSCode 设置树列表 ScrollableElement `alwaysConsumeMouseWheel`,
  非 passive wheel 监听自己滚动并 `preventDefault`。内容区挂非 passive 原生 wheel 监听(React onWheel 是 passive):目标是已聚焦
  `input[type=number]` 时 `preventDefault` 并把位移(按行 ×16、按页 ×可视高度)交给内容区 `scrollBy`;未聚焦的数字框与其余位置
  走浏览器默认滚动。e2e `setting-number-wheel-scroll.spec.ts`
- 结果计数(「匹配 N 项」/「未找到匹配」)静态显示,经常驻播报区(`src/lib/announce.ts`,见 `live-announcer`)polite 播报:
  计数行本身不是 live region(它随搜索结果区挂载,与内容同次提交出现,从空查询开始的第一次结果读屏不播报)。照 VSCode
  `SEARCH_DEBOUNCE`(200ms)在输入停下后播一次,离开搜索时待播作废;结果重新计算(查询 / 注册表 / 语言变化)才播。
  刻意差异:改值不播(VSCode renderTree 每次 config 更新都 `aria.status` 计数,Continuo 改值不重算结果,不重复播报)
- 带查询打开(`requestSearchQuery` / `openSettingsWithQuery`,VSCode `openSettings({ query })` + `focusSearch`):面板挂载时或
  已打开时收到请求 → 取走查询(只用一次)、填进搜索框并聚焦
- 搜索框聚焦:只在面板被打开 / 激活时(VSCode SettingsEditor2 被打开或获焦时 focusSearch)—— 用户入口打开 / 激活、点设置 tab
  由 dock 聚焦面板内容(落点即搜索框,见 `open-panel-focus`),重启后设置为主窗活动面板时由恢复聚焦负责(见
  `window-state-restore` 第 3 条)。面板挂载本身不聚焦(不 autoFocus):重启时设置在非活动组也会挂载,此前会抢走活动编辑器的
  焦点并把所在组变成活动组、窗口标题变「设置」

### Panel 生命周期(单例)

- `openOrFocusPanel('settings', 'settings', 'Settings')`:
  - panel 不存在 → `api.addPanel({ id, component, title })`
  - panel 已存在 → `panel.api.setActive()`(不重建)
- 用户关 tab → panel unmount,但 `activeTabId` 保留(决策 #2)
- 重新打开 → 还原到关闭前选中的 tab

### Store API

```ts
interface SettingsState {
  activeTabId: string | null;
  setActiveTabId: (id: string) => void;
  pendingSearchQuery: string | null;            // 待填进搜索框的查询
  requestSearchQuery: (query: string) => void;
  takeSearchQuery: () => string | null;          // 取走并清除
  // 另有快捷键页的搜索焦点请求(tabSearchFocusRequested,见 app-menu-bar)
}
```

无 `isOpen` / `open` / `close`(panel 生命周期由 dockview 管)。
原 `open(tabId?)` 调用方改为:`setActiveTabId(tabId)` + `openOrFocusPanel(...)`。

### 命令 `settings.toggle`(⌘,)

- 由 SettingsPanelPlugin 注册,fn 走 `toggleSettingsPanel()` helper
- toggle 语义 + sidebar 副作用 — 见 `settings-toggle` 主题
- 旧命令 ID `settings.open` 已重命名为 `settings.toggle`(行为也变 toggle)

## 不在本主题验证

- dockview API 真实行为(layout 持久化等)— 已由 layout-persistence topic 持有
- Tab registry 排序 / disposable — 已由 setting-tab-registry topic 持有
- 命令注册 / hotkey — 已由 command-hotkeys topic 持有
- Plugin 贡献 settingTab — 已由 plugin-base / plugin-contributions-core 持有
