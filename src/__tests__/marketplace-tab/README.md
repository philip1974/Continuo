# MarketplaceTab(插件市场 SettingTab)

行为契约:**启动调 fetchMarketplaceIndex,loading=spinner;ok=渲染卡片列表 + 搜索框 + tag 过滤 + Git URL 安装段;
error=显示错误 + 提示。每张卡:已安装(installed map)显「已安装」,未装显「安装」按钮 →
coApi.plugins.installFromGit + 记入会话级待重启 store;有可用更新(updateStore)→ 显「更新」按钮 →
installFromGit(overwrite,不卸载)+ reload;ratings 显示评分。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/marketplace/MarketplaceTab.tsx` | UI |
| `src/marketplace/fetcher.ts` | fetchMarketplaceIndex |
| `src/marketplace/update-store.ts` | useAvailableUpdates(可用更新,派生) |
| `src/marketplace/reviews-store.ts` | rating 数据 |
| `src/marketplace/filter.ts` | applyFilter / collectAllTags |

## 关键行为

### loading / error / empty

- 初始 → spinner
- fetch 失败 → 「拉取索引失败:${msg}」;网络类失败(`MARKETPLACE_NETWORK`)msg 为三语「无法连接插件市场,请检查网络后重试」,
  不显示「Failed to fetch」;HTTP 非 2xx 时附「HTTP <状态码>」
- 错误行下的提示:网络类失败已在错误行写「检查网络后重试」→ 提示换成不重复的补充「索引托管在 GitHub 上;若 GitHub
  暂不可达,请稍后再试」(`marketplace.index_fetch_hint_network`);服务器回了 HTTP 错误(错误行「插件市场返回错误(HTTP 500),
  请稍后重试」已说了,服务器也连得上)→ 不显示提示(第七十四轮审计 A4);其它失败仍显示通用 `marketplace.index_fetch_hint`
- 评分 / 评价计数按单复数(en:(1 review) / (2 reviews)、1 like / 3 likes;见 i18n-count-plural)
- 拉到空数组 → 「暂无插件」+ 索引仓库链接;空态只静态显示(不带 role / aria-live —— 与内容同次出现的 live region 多数读屏
  不播),经常驻播报区(`src/lib/announce.ts`)assertive 播一次(VSCode extensionsViews updateBody:消息 aria.alert)

### 列表渲染 + 计数

- 「显示 N / 共 M 个插件」+ 「⟳ 刷新评分」按钮
- 点刷新评分 → reviewsStore.refresh(true)

### 搜索 / tag

- query 输入 → applyFilter
- tag 多选 → applyFilter
- 选中后显「清除筛选」按钮 → clearTags;按钮随清除卸载 → 焦点交回搜索框(同空态;VSCode clearExtensionsSearchResults 后 focus 搜索框)
- 过滤后无结果给下一步:无选中标签 →「没有与「{query}」匹配的插件」(不提并不存在的标签筛选)+「清除搜索」;有选中标签 →
  「没有匹配的插件。换个搜索词或清除标签筛选」+「清除筛选」(有搜索词时另有「清除搜索」);清除后焦点回搜索框

### 卡片(MarketplaceCard 受 props 驱动)

- installed=true → 「已安装」disabled
- pendingRestart=true → 「等重启」
- updateAvailable=有 → 「更新」按钮
- installing=true → 「安装中…」
- 点「安装」 → coApi.plugins.installFromGit
  - ok → recordPendingInstall(已在列表的更新 / 覆盖重装不记),msg=「已安装 X vY」—— 只陈述安装结果,**不写「已启用」**:
    安装后插件可能因权限被全部拒绝 / 激活失败而未启用
  - 抛 / ok=false → msg=「✘ …」
- 启用结果从 PluginManager 实时状态派生(`install-live-state.spec.tsx`):已在插件列表的卡片显示一行状态 ——
  enabled「已启用」/ disabled「已禁用」/ failed 显示本地化原因(如「所需权限已被拒绝:文件系统」,同插件页是静态说明、不作 live region,失败只由 plugin-failure-notify 的通知播报);
  Git URL 段安装成功后同样跟随所装插件的实时状态。插件页 Git 安装成功文案同改为「已安装 X vY」(行内已显示状态)。
  - 授权弹窗未答复(`PluginListItem.grantPending`:安装后热激活 / 启动激活弹出的授权)→ 不显示 / 不播报「已启用」
    (此时 status 仍是 enabled,拒绝后翻成失败);答复后照实时状态显示。
- 成功类结果消息带对插件安装状态的断言(`InstallOpMsg.asserts`),状态与之不符即失效、此后一直不显示(`liveInstallOpMsg`;
  页面没挂着时也随插件列表 / 待重启记录变化推进,回来照样不显示):
  - 「已安装 / 已更新 / 已是最新」(插件 id + 版本 + 写消息时列表里的版本):不再已安装(含其它窗口卸载)或版本变成别的即失效;
    覆盖更新热重载登记新版本前列表仍是旧版本,不算变化 —— 但只到观察到新版本为止(v1→v2 更新后卸载、再装回 v1 不再显示「已更新到 v2」);
  - 「已安装,重启后加载」(EEXIST,他窗装的):插件登记进列表后又不在(含其它窗口卸载)即失效;
  - 插件页「已卸载 X」:该插件重新出现即失效(之后再卸载也不重现)。
  卡片、市场 Git URL 段与插件页 Git URL 段同一规则。失败消息不带此断言,照旧保留。

### 评论星级

- 聚合评分与单条评论的星级 `role="img"` + `aria-label`(「{avg} 星」;无 role 的 span 上 aria-label 不构成可访问名);
  聚合评分在展开按钮内,按钮可访问名以星级名称开头而非一串 ★;可见平均分 `aria-hidden`,名称不重复评分(「5.0 星（1 评价）」)。
- 评论时间(`formatDateAt`):1 小时内「N 分钟前」、1 天内「N 小时前」、30 天内「N 天前」,更早显示**本地**日期 `YYYY-MM-DD`(同 GitHub 网页，不是 UTC 日期)

- 点「更新」→ 原子覆盖安装;成功文案按覆盖前的启用意图(`PluginListItem.enabledIntent`,热重载据它重新激活,不看瞬时 status,
  同插件页 Git 覆盖更新):有意图 →「已更新到 {name} v{version} — 已重新加载」;无意图(禁用 / 失败且已无意图)→「已更新 {name} v{version}」
- 进行中的隐藏 `role=status` 按操作播报:安装「安装中…」、更新「更新中…」(与按钮可访问名一致)

### 进行中状态跨切页保留(install-ops-store)

- 卡片安装 / 更新、底部「从 Git URL 安装」的进行中状态、同步单飞闸门与结果消息存在会话级 store
  `src/plugins/install-ops-store.ts`(卡片共用一个槽位、消息按插件 id;Git URL 段一个槽位),不随设置页切换卸载丢失
  (对齐 VSCode:安装状态在 ExtensionsWorkbenchService)
- 进行中切到别的设置页再回来 → 按钮仍「安装中… / 更新中…」(`aria-busy` + `aria-disabled`),再点不重复安装;完成后结果消息显示在回来后的页面

### 卡片窄宽布局(容器查询)

- 卡片根节点是尺寸容器(`@container`);卡片窄于 28rem 时头部可换行、操作按钮独占下一行(`@max-md:basis-full`),
  窄于 24rem 隐藏首字头像 —— 安装按钮不再盖住 Verified 徽标
- 首字头像取名称首个非空白的完整字素(`src/lib/first-grapheme.ts`,Intl.Segmenter):emoji 不拆半个代理对、组合字符整体保留、
  前导空格跳过;全空白显示「?」占位(设置导航无图标插件页签的首字占位同一规则)
- 标题行 `flex-wrap`;插件 id 与底部仓库链接 `min-w-0 truncate`(`title` 给全文),不画出卡片;底部作者 / 标签行可换行

### 索引加载失败

- 失败块 `role=alert` 播报原因 + 提示;其外有「重试」按钮(不进 alert 播报内容)
- 点「重试」→ 回到加载态并重新拉取索引(reloadToken 递增重跑拉取 effect,同 QuickOpenModal 扫描失败重试)
- 重试后焦点不丢(「重试」按钮随加载态卸载):加载中焦点在加载状态块(`tabIndex=-1`),成功后移到搜索框,再次失败移到新的「重试」按钮;首次加载不抢焦点

### 评分刷新

- 刷新失败(error 非空)→ 错误文案 `role=alert`
- 未配置 GitHub token(store `unavailable`)是正常状态:默认静默不显示任何提示(对齐 VSCode 市场无鉴权时不报错);
  仅当用户手动点过「刷新评分」才显示一行中性提示(`text-fg-dim`,三语 `marketplace.reviews.unavailable`;只静态显示,
  出现时经常驻播报区 polite 播一次)

### Git URL section

- 不依赖市场索引:加载中 / 失败(断网)/ 空索引 / 有条目四种状态都渲染「从 Git URL 安装」段(VSCode:离线仍可从 VSIX 安装)
- 安装 / 更新失败文案「安装失败:原因」,不带内部错误码 `[CODE]`(code 已随 data-code / 日志带走);无效 URL(`BAD_URL`)
  文案说明仅支持以 https:// 开头的 Git 仓库地址(main 端 installFromGit 只接受 https://)

- 见 GitUrlInstallSection(同 PluginsTabContent 内嵌但独立 component);成功同样记入待重启 store
  (跨页共享行为见 `pending-installs-store/`)
- 与插件页同一流程(`src/plugins/git-url-install.ts` 的 `runGitUrlInstall`):EEXIST 且该 id 已在本窗口列表 → 版本不同弹确认
  「「{name}」已安装 v{旧},覆盖并更新到 v{新}?」,确认后 overwrite 安装(带 `expectedId`,仓库已换成别的插件则不覆盖)并提示「已更新 …」(按启用意图决定是否「已重新加载」)、清空输入;
  确认那一刻按最新列表重新判断(弹框后在市场卡片已更新到更新版本 → 不降级并明确提示;详见 `plugins-tab-content/`);
  同版本提示「已是最新版本」;不在列表(其它窗口装的)才提示「已安装 — 重启后加载」(此前市场段一律提示重启后加载,无更新入口)
