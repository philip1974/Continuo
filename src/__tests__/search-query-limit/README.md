# search-query-limit(E279)

## 行为契约

搜索框 query 长度上限。`src/lib/search-query.ts` 的 `clampSearchQuery` / `MAX_SEARCH_QUERY_LEN` 是 Quick Open
与 Command Palette 等模糊搜索入口的单一来源。

query 不限长时,畸形粘贴超长字符串一次性进 fuzzyFilter → 对最多数千候选做小写化 + 模糊匹配 =
O(results × queryLen) CPU + 大字符串分配,单次 paste 卡死 renderer。各 store 的 `setQuery` 截断 query。

### 规则

1. `clampSearchQuery`:≤ MAX_SEARCH_QUERY_LEN 原样,超长截断到上限(UTF-16 码元);不切开代理对 —— 上限落在
   代理对中间时整个字符去掉(同 Chromium 对 maxLength 截断插入文本),结果可能少于上限。
2. quick-open store 与 command-palette store 的 `setQuery` 都经 clampSearchQuery。
3. 家族接线守卫:两个 store 源码都调用 clampSearchQuery(防某入口漏接/回归)。
4. 受控搜索输入框(设置搜索、快捷键搜索、搜索视图、大纲筛选、插件市场、终端查找、Quick Open、命令面板,以及经共享
   picker 切片 `setQuery` 截断的颜色主题 / 显示语言 / 编码 / 切换窗口 / 最近打开 / 定义选择器;源码守卫:任何调
   `setQuery(` 的组件都必须设)设原生
   `maxLength={MAX_SEARCH_QUERY_LEN}`:到上限后在中间输入被浏览器拒绝,已有内容与光标不变;超长粘贴由浏览器截断到上限
   (不留孤立代理)。此前只在 onChange 截断 → 截断值与 DOM 不同,React 回写 value 把光标甩到末尾、末尾字符被悄悄删掉。
   (VSCode 这些输入框不限长;上限是 E279 的安全设计,保留。e2e:`tests/e2e/search-query-max-length.spec.ts`。)
