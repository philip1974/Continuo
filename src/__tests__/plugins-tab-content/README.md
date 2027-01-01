# PluginsTabContent(插件 SettingTab 主体)

行为契约:**三段视图:贡献点统计(实时聚合 panels/commands/statusBar/ribbon/settingTabs/settingItems/decorators/explorerContextMenu/editorActions)
+ 内置插件清单(CORE_PLUGINS 静态)+ 第三方插件清单(从 PluginManager.listAll()
订阅 PluginManager 的列表变化 + Git URL 安装表单)。每条第三方:重载 / 启用-禁用 / 权限编辑(manifest.permissions 非空)/ 卸载。
卸载走 ConfirmDialog;权限走 PermissionEditorModal。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/settings/PluginsTabContent.tsx` | UI |
| `src/plugins/PluginManager.ts` | getUserPluginManager / setUserPluginManager singleton getters |
| `src/plugins/permissions/co-permission-store.ts` | getUserPermissionStore getter |
| `src/plugins/registries/*` | 9 类 registry(贡献点统计) |

## 关键行为

### 贡献点统计

- 渲染 9 行:Panel/命令/StatusBar/Ribbon/设置 Tab/设置项/Explorer 装饰器/Explorer 右键菜单/Editor Action
  (设置项与右键菜单同其它行口径:注册表全部条目计数,示例为 id)
- 每行 label + count + samples(用 ' · ' 拼接,空 → '—')
- 任一 registry change → 重新计算

### 内置插件清单

- 4 条静态:core.editor / core.terminal / core.output / core.plugins;名称与描述走 catalog(三语,zh 显示编辑器 / 终端 / 输出 / 插件管理),第三方插件仍显示 manifest 名

### 第三方插件清单

- getUserPluginManager()=null → 视为空
- listAll()=[] + 无 pendingInstall → 「暂无第三方插件」+「浏览插件市场」按钮(切到 `core.marketplace` 设置页签,焦点交给导航里的市场页签)
- 区块顺序:用户插件 → 贡献点统计 → 内置插件清单(用户要管理的是自己装的插件,同 VSCode 扩展视图「已安装」在最上;自检信息次之)
- pendingInstall 存在 → 显示 ⏳ 行 + 待重启提示 +「立即重启」(见 `plugin-install-enable/`);连续安装多个 → 每个一行;
  id 已出现在插件列表(已加载 / 覆盖重装)→ 不再显示待重启行
- 已安装插件顺序(对齐 VSCode `extensionsViews.ts` `filterInstalledExtensions` 默认排序):启用(运行中,`status='enabled'`)在前,
  禁用 / 激活失败在后,同组按 `manifest.name` 以当前界面语言 `localeCompare`;与文件系统枚举顺序无关。本页打开期间启用 / 禁用不重排
  (VSCode 视图打开期间不重排),新出现的插件按排序插到它在新排序里前一项之后(`mergeAddedExtensions`),下次进入本页重新排序。
  刻意差异:VSCode 的不兼容 / 弃用 / 过时 / 待操作分组与语言包优先在 Continuo 无对应(无效插件另成一段排最前),未移植
- plugin status='enabled' → 显「禁用」按钮
- plugin status='disabled' → 显「启用」(primary)
- plugin status='failed' → 显「启用」(primary,重试)+「禁用」
- 「启用 / 禁用」是同一个按钮(固定槽位,只换文字 / 动作 / 样式):点后状态切换,焦点仍在该按钮上(对齐 VSCode 扩展页),
  不掉到 body;failed 行的「启用」重试成功后随状态消失 → 焦点交给同一行的切换按钮。焦点已被用户移到别处则不抢
- manifest.permissions 非空 + permStore 存在 → 显「权限」按钮
- 授权弹窗未答复(`grantPending`)→ 该行与用户点「启用」等授权时同一表现:切换按钮「启用中…」(`aria-busy`),整行 `aria-disabled`;
  答复后恢复(不显示可点的「禁用」)
- Git URL 段「已安装 / 已是最新」消息在该插件被卸载(含其它窗口)或版本变了后不再显示;「已卸载 X」在该插件重新装上后不再显示
  (之后再卸载也不重现;同 marketplace-tab `liveInstallOpMsg`)
- error / warning 文案显示(权限按本地化名称,见 plugin-failure-notify);error(运行失败 / 无效插件原因)、warning(部分授权等)与「等待其他窗口授权」
  都是插件当前状态的静态说明,不带 role / aria-live —— 失败只由 plugin-failure-notify 的通知播报一次,行内 alert 会在每次打开 / 切回插件页重新警报并与通知重复
  (VSCode 扩展列表的状态 / 警告不作 live region;随行一起出现的 live region 多数读屏也不播)

### Git URL 安装

- 输入空 + 按钮 disabled
- 安装中 → 文案变「安装中…」+ disabled + Input disabled
- ok=true → installMsg=「✔ 已安装 …」+ 记入会话级待重启 store(跨页共享,见 `pending-installs-store/`)+ gitUrl 清空
- ok=false → installMsg=本地化原因(不带内部错误码 `[CODE]`;`BAD_URL` 附「仅支持 https:// 仓库地址」指引)
- EEXIST(插件已在盘上,main 带回仓库 manifest 的 id / name / version)——对齐 VSCode「对已安装扩展再次安装 = 覆盖 / 更新」:
  - 该 id 已在本窗口列表、版本不同 → ConfirmDialog「「{name}」已安装 v{旧},覆盖并更新到 v{新}?」;确认 → `installFromGit(url, true, { expectedId: id })`
    覆盖(watcher 热重载,新增权限照常走授权确认),提示「已更新 …」并清空输入;取消 → 什么都不做
    - 文案按覆盖前(确认那一刻)的启用意图(`PluginListItem.enabledIntent`,watcher 热重载据它重新激活,不看瞬时 status):有意图(启用中,或失败但仍有启用意图)→「已更新 {name} v{version} — 已重新加载」;无意图(禁用)→「已更新 {name} v{version}」,不说已重新加载
    - 确认那一刻按最新列表重新判断(确认可能隔很久,其间插件被市场卡片更新 / 卸载;对齐 VSCode `installFromVSIX` 执行时重取本地扩展):
      已装版本未变 → 覆盖;已变成与仓库同版本 →「已是最新」;已变成比仓库更新的版本 → 不降级,提示「「{name}」已安装更新的版本 v{x}(仓库中为 v{y}),未覆盖」;
      变成另一个较旧版本 → 按新的已安装版本重新确认;已卸载 → 不再覆盖,按全新安装(`installFromGit(url, false, { expectedId })`)
    - 仓库 HEAD 已换成别的插件 → main 以 `PLUGIN_ID_MISMATCH` 拒(不覆盖别的插件),提示「安装失败:仓库中的插件已不是「{name}」,未覆盖安装」
  - 已在列表且同版本 → 提示「「{name}」已是最新版本 v{版本}」(非错误,不弹确认)
  - 不在列表(其它窗口装的)→「{插件名} 已安装 — 若尚未出现在插件列表中…重启后加载」(用插件名而非仓库名)
- 抛 → installMsg=「✘ ${err}」
- 流程与市场底部 Git URL 段共用 `runGitUrlInstall`(`src/plugins/git-url-install.ts`);进行中状态、确认框与 installMsg 存在会话级
  `src/plugins/install-ops-store.ts`(本段槽位):安装中切到别的设置页再回来 → 按钮仍「安装中…」、不能再次提交,完成后结果显示在回来后的页面;
  已显示过的结果切走再回来仍显示,但不再重复播报(结果静态显示、经常驻播报区播报,见 `result-message/`)

### 操作按钮

- 重载 → mgr.reload(p.id)(列表经 useUserPluginList 订阅 PluginManager 自动更新)
- 禁用 → mgr.disable(p.id)
- 启用 → mgr.enable(p.id)
- 卸载 → 弹 ConfirmDialog,确认 → mgr.uninstall
- 进行中(对齐 VSCode `ExtensionState.Uninstalling`:卸载按钮显示「Uninstalling」不可点,启用 / 禁用在非 Installed 状态不可用):
  某插件的重载 / 启用 / 重新启用 / 禁用 / 卸载进行中,该行全部按钮 `aria-disabled="true"`(不用原生 disabled,焦点留在按钮上),
  进行中的按钮显示「启用中… / 禁用中… / 重载中… / 卸载中…」(三语)并标 `aria-busy`,行内视觉隐藏 `role=status` 镜像进行中操作;
  再点任一按钮不执行(卸载不再弹确认框)。进行中状态在会话级 `usePluginLifecycleOps`(`install-ops-store.ts`,同步单飞闸门):
  切到别的设置页再回来仍显示进行中、仍不能再点;卸载完成后「已卸载 …」结果不被第二次操作的报错覆盖
- 插件已不在(并发卸载等)→ PluginManager 抛 `PLUGIN_NOT_FOUND`,界面按 `errors.PLUGIN_NOT_FOUND` 本地化,不显示英文原文
  (e2e:`tests/e2e/plugins-tab-lifecycle-busy.spec.ts`,主进程卸载延迟 3 秒的桩)
- 插件目录在应用外被删(行仍保留,见 PluginManager handleDirChanged)→ 点「重载」PluginManager 抛 `PLUGIN_DIR_MISSING`,
  界面按 `errors.PLUGIN_DIR_MISSING`(「插件目录已不存在」)本地化,不显示英文原文

### 权限按钮

- 点权限 → 设 permEditTarget,弹 PermissionEditorModal
- 关 → 清 permEditTarget
- 保存后(main 广播 permissions-changed → `PluginManager.handlePermissionsChanged`)行内授权说明按当前授权重算并刷新列表
  (撤销即时生效、插件不重启,激活时写下的说明会过时):运行中插件全授 → 警告消失;部分 →「部分授权:已授 …;未授 …」列当前的;
  全未授 →「⚠ 所需权限已被拒绝:…」(插件仍在运行);因激活前权限门被拒而失败的插件 → 原因只列仍未授予的,已全授 →
  「所需权限现已授予,点「启用」加载插件」(不自动启动;失败通知按 code + message 去重,只改 params 不再弹通知)
  (e2e:`tests/e2e/plugin-permission-editor-warning.spec.ts`)
- 撤销 `mcp-tools` 时插件的 MCP 工具被注销(或部分授权启动时注册被拒),补授后工具不会自己回来 → 行内提示
  「MCP 工具权限现已授予,点「重载」恢复插件的 MCP 工具」(不显示成一切正常;不自动重载);点「重载」后工具恢复、提示消失
  (e2e:`tests/e2e/plugin-mcp-tools-regrant.spec.ts`)

- 无效插件行的名称 / 版本截到 256 码元时不切开代理对(行标题、失败通知不显示 �;同 main 侧 clampStr)。(边界审计第 384 轮,`invalid-plugin-row-surrogate`)
