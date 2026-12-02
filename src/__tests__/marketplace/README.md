# marketplace(插件市场浏览 Phase 1)

行为契约:**fetchMarketplaceIndex 拉 raw.githubusercontent.com 上的 index.json,
1h memory + sessionStorage 缓存;网络失败有 cache 时回落,无 cache 才抛。
entryToGitUrl / entryToManifestUrl 把 entry.repo + branch 拼成可用 URL。**

> 计划详见 doc/13-插件商店.md。

## 模块

| 文件 | 职责 |
|---|---|
| `src/marketplace/types.ts` | MarketplaceEntry interface + URL 拼接 |
| `src/marketplace/fetcher.ts` | fetchMarketplaceIndex + cache 策略 |
| `src/marketplace/MarketplaceTab.tsx` | SettingTab UI(浏览,Phase 2 加 install) |

## 关键行为

### entryToGitUrl(entry)

- `https://github.com/${entry.repo}.git`
- 直接喂给 v4.5 installFromGit

### entryToManifestUrl(entry)

- `https://raw.githubusercontent.com/${entry.repo}/${branch ?? 'HEAD'}/manifest.json`(缺 branch → `HEAD` = 远端默认分支,与安装 clone 默认分支一致)
- 用于 Phase 3 拉远程 manifest 取 version

### branch 校验(isValidMarketplaceEntry / main installFromGit 共用 `isValidGitBranch`)

- 段级:非空、无前导/尾随 `/`、无 `//`、每段仅 `[A-Za-z0-9._-]`、不以 `-` 开头(argv 注入)
- 另按 `git check-ref-format` 拒:任意位置 `..`、组件以 `.` 开头或以 `.lock` 结尾、整体以 `.` 结尾(否则 clone 必败)
- 显式 `HEAD` 拒(`git check-ref-format --branch HEAD` 非零;按字面区分大小写,`head`/`foo/HEAD` 合法);缺省 branch 时 URL 内部用 `HEAD`、clone 不传 `--branch`

### fetchMarketplaceIndex(forceRefresh = false, onStaleFallback?)

- in-memory cache 优先,过期前 free hit
- memory cache miss → sessionStorage cache 兜底(冷启重 hydrate)
- cache 全部 miss → fetch 网络,成功更新两层 cache
- fetch 失败 + 有 cache → 返 cache(过期也返,better than nothing),并以该错误调 `onStaleFallback`(更新检查据此判「不完整」)
- fetch 失败 + 无 cache → 抛
- 网络类失败(fetch 本身 reject:断网 TypeError('Failed to fetch') / 超时 / 中止;HTTP 非 2xx)统一抛稳定码
  `MARKETPLACE_NETWORK`(原错误在 `cause`,HTTP 失败另带 `status`),界面按 `errors.MARKETPLACE_NETWORK` 三语本地化,
  不把英文原文透给用户
- forceRefresh=true → 跳缓存直接 fetch

### fetchPluginManifest(entry)

- 网络类失败与索引同口径:fetch reject → `MARKETPLACE_NETWORK`(原错误在 `cause`);HTTP 非 2xx → `MARKETPLACE_NETWORK` + `status`
  (「检查更新失败」提示按 `errors.MARKETPLACE_NETWORK` 本地化)
- 响应体不是 JSON,或 id / name / version 不合规(缺字段、非 semver、超长)→ 抛稳定码 `MARKETPLACE_RESPONSE_INVALID`
  (按 `errors.MARKETPLACE_RESPONSE_INVALID` 本地化,不显示 SyntaxError 等英文原文;索引响应不是 JSON 同样)

### 评分拉取(main `fetchReviewNodes`)

- 同口径:fetch reject / HTTP 非 2xx → `MARKETPLACE_NETWORK`,响应体不是 JSON → `MARKETPLACE_RESPONSE_INVALID`(原错误在
  `cause`,safeHandle 记日志);无缓存时「刷新评分失败:…」按 `errors.<CODE>` 三语本地化,不显示 `HTTP 503` / SyntaxError
  英文原文(`49-polish-bugfixes/security-marketplace-token-main.spec.ts`)。GraphQL `errors` 仍带服务端原文(`GraphQL: …`)。

### 点赞数 / 计数判定(`isReviewCount`)

- 「非负安全整数」判定在 `electron/shared/marketplace-review-limits.ts` 单一来源:main `toNode` 截断、renderer
  `parseReview` 新拉解析、`isValidReview` / `isValidAggregateRecord` 缓存读回共用;不合法的点赞数归 0、缓存当 miss。
- `parseReview` 的入参形态 `RawDiscussion` 由 shared `MarketplaceReviewNode` 派生(仅 thumbsUp 可选),不再逐字段手抄。

