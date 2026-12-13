# 自动检查插件更新可关闭(隐私:extensions.autoCheckUpdates)

行为契约:**设置「自动检查插件更新」(`extensions.autoCheckUpdates`,默认开)关掉后,Continuo 不再自行检查已装插件的更新** ——
启动时不检查,打开插件市场页也不顺带检查;更新检查的请求(GitHub 上的市场索引 + 每个已装插件的 manifest,从中可看出装了
哪些插件)一个都不发。市场页的「检查更新」按钮随时手动检查。对齐 VSCode `extensions.autoCheckUpdates`
(`src/vs/workbench/contrib/extensions/browser/extensions.contribution.ts`:boolean、默认 true、`usesOnlineServices`)与
`workbench.extensions.action.checkForUpdates`「检查扩展更新」。

## 行为

1. 设置项 `extensions.autoCheckUpdates`:布尔,默认开,在「通用」页,三语标题 / 说明(说明写明检查会向 GitHub 上的插件市场
   发请求)。
2. 启动:插件扫描完成时读设置(`initPluginsThenCheckUpdates(manager, refresh, autoCheckUpdatesEnabled)`),关 → 不调用
   `refresh`,零请求;开 → 照旧检查一次。
3. 插件市场页:挂载时开 → 顺带检查(此前行为);关 → 只拉市场列表本身(浏览市场需要它),不拉已装插件的 manifest。
4. 市场页「检查更新」:手动检查(进行中禁用、`aria-busy`);完成后三态(`refresh()` 返回 `{ ok, failed, error }`,
   索引抛 / 回落缓存或任一已装插件的 manifest 没拉到即 `ok: false`):
   - 提示只静态显示(`data-update-check-note`,不带 role / aria-live —— 与内容同次出现的 live region 多数读屏不播),每次检查
     完成经常驻播报区(`src/lib/announce.ts`)播一次:失败 assertive,已是最新 / 部分失败 polite(VSCode 已是最新弹 info 对话框、
     失败经通知 aria.alert)。
   - 检查完整且没有可用更新 → 「已安装的插件都是最新版本」(polite);
   - 检查不完整且没有可用更新 → 「检查更新失败:<原因>」(assertive,错误色;原因走 localize-error,断网 =「无法连接插件市场」),
     **不显示「已是最新」**(断网时此前误报已是最新);
   - 有可用更新 → 卡片出现「更新」按钮、侧栏角标(同自动检查)。
   - 检查不完整的提示按失败面(第七十三轮审计 A5;`refresh()` 另返回 `total` 与 `failedNames`):要检查的插件**全部**没拉到
     (或索引都没拿到)→ 「检查更新失败:<原因>」(assertive,错误色;有可用更新时同样如此,此前误说「部分」且用 status);
     只有**一部分**没拉到 → 「部分插件未能检查更新(<插件名,按语言连接>):<原因>」(polite)。
   - 原因:连不上(断网 / 超时)=「无法连接插件市场,请检查网络后重试」;服务器回了 HTTP 错误 =「插件市场返回错误(HTTP 500),
     请稍后重试」(此前说成网络问题,且在句号后再拼「:HTTP 500」造成标点重叠)。市场页索引加载失败同一口径。
   对齐 VSCode `workbench.extensions.action.checkForUpdates`:`checkForUpdates()` 里 `galleryService.getExtensions` 失败即 reject,
   命令报错,只有成功且没有过期扩展才弹「All extensions are up to date」。
5. 设置由关变开(本窗口改,或别的窗口改后经 main 广播同步到本窗口设置 store)→ 主窗立即检查一次(`checkUpdatesWhenAutoCheckEnabled`,
   main-app 接线);开着再写开、开 → 关不检查。对齐 VSCode `ExtensionsWorkbenchService` 的 `onDidChangeConfiguration`:
   `AutoCheckUpdatesConfigurationKey` 变化且已开 → `checkForUpdates('Enabled auto check updates')`。

## 刻意差异

- VSCode 设置在「扩展」分类;Continuo 没有扩展设置页(插件市场页是自定义页面),放在「通用」。
- 「检查更新」放在市场页摘要行(VSCode 在扩展视图标题栏菜单 / 命令面板)。

## 规范

- `auto-check-updates.spec.tsx`:设置项默认值与三语;启动关 → 索引 / manifest 替身零调用,开 → 各一次;市场页关 → 只拉列表、
  manifest 零调用,「检查更新」后调用并显示已是最新;开 → 挂载即检查;「检查更新」三态(manifest 失败 / 索引回落缓存 → 检查失败、
  不显示已是最新;全部失败但有更新 → 显示更新 + 检查失败 assertive 播报;部分失败 → 列出插件名、polite 播报;
  已是最新 polite 播报、再检查再播;HTTP 错误文案与标点,三语);关 → 开立即检查(本窗口 / 跨窗同步),开 → 开 / 开 → 关不检查。
