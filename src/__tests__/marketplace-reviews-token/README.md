# 市场评分只用专用令牌(隐私:不悄悄用 GITHUB_TOKEN)

行为契约:**插件市场的评分只在用户专门为 Continuo 设置了 `CONTINUO_MARKETPLACE_GITHUB_TOKEN` 时才带令牌请求 GitHub;
通用的 `GITHUB_TOKEN`(很多人为 gh / CI 工具设在 shell 里)一律不读。用了令牌时评分区标明「以你的 GitHub 身份获取」。**
此前 main 读 `GITHUB_TOKEN`:用户不知情地以其 GitHub 身份调用 GraphQL(请求可与账号关联)。VSCode 市场不用用户的
GitHub 令牌;用户选定改用专用变量(第七十一轮审计)。

## 行为

1. main `fetchReviewNodes()`(`electron/main/services/marketplace-reviews.service.ts`):只读 `CONTINUO_MARKETPLACE_GITHUB_TOKEN`;
   未设 → `{ available: false }`、零请求(即使设了 `GITHUB_TOKEN`);设了 → `Authorization: Bearer <该令牌>`。
2. 评分区(市场页摘要行下):评分已取得(`lastFetchedAt` 有值、非「不可用」、无错误)→ 一行中性说明「评分以你的 GitHub 身份获取
   (CONTINUO_MARKETPLACE_GITHUB_TOKEN)。」;没有令牌时不显示(手动刷新后显示「未配置 GitHub 令牌(设置
   CONTINUO_MARKETPLACE_GITHUB_TOKEN 后可用)」)。
3. 文档(`src/marketplace/README.md`)与三语提示改为新变量名,说明通用 `GITHUB_TOKEN` 被忽略。

## 规范

- `reviews-token.spec.tsx`:只设 `GITHUB_TOKEN` → 不可用、fetch 替身零调用;设专用变量 → 带它请求(两者都设时用专用的);
  评分区「以你的 GitHub 身份获取」只在评分取得时显示;三语「未配置」提示写新变量名、不再提裸 `GITHUB_TOKEN`。
- `49-polish-bugfixes/security-marketplace-token-main.spec.ts`:令牌只在 main、固定查询、分页等(改用新变量名)。
