# Quick Open 文件打分(VSCode fuzzyScorer 对齐)

VSCode ⌘P(anythingQuickAccess)用 `src/vs/base/common/fuzzyScorer.ts` 的 `prepareQuery` + `scoreItemFuzzy` +
`compareItemsByFuzzyScore` 给文件打分排序:先对文件名(label)打分 —— 完整一致 / 前缀命中最高、短文件名优先、连续命中加分;
文件名不命中再对「目录 + 分隔符 + 文件名」打分;查询按空格拆成多段,每段都要命中。旧实现对整条相对路径做贪心最左子序列,
输入完整文件名(`CodeEditor.tsx`)时往往排不到第一,多个词(`quick open`)要求路径里真有空格、几乎搜不到。

## 模块

| 文件 | 职责 |
|---|---|
| `src/lib/fuzzy-scorer.ts` | VSCode fuzzyScorer 移植(MIT,注明来源):`scoreFuzzy` / `prepareQuery` / `scoreItemFuzzy` / `compareItemScores` |
| `src/plugins/quick-open/quick-open-filter.ts` | Quick Open 候选 → 打分、排序(同分「最近打开」优先)、命中区段(行高亮) |

## 行为(`quick-open-fuzzy-score.spec.ts`)

- 输入完整文件名:该文件排第一(胜过路径里散落着这些字符的长路径,如 `editor-tab-git.spec.tsx`)
- 输入文件名的一部分(不分大小写,如 `codeeditor`):文件名前缀命中的排在前;同前缀时短文件名在前
- 多个同名文件(`index.ts`):路径更短的在前
- 查询含 `/`:按「目录 / 文件名」打分(`quick-open/store` 命中 `src/plugins/quick-open/store.ts`)
- 查询按空格拆段、每段都要命中,段的顺序无关(`quick open` / `open quick` 都命中 `QuickOpenModal.tsx`);任一段不命中 → 不显示;重复的段只算一次、最多取 16 段(去重后，其余忽略;粘贴大段多词文字时每个文件要对每段打分，此前 2 万个文件上卡 3–4 秒)
- 同分时「最近打开」的文件在前(Continuo 既有加权)
- 命中区段分别落在文件名 / 目录上(列表行高亮用)
- 小写化改变长度的字符(`'İ'.toLowerCase()` 是 i + U+0307 两个码元):小写形式一律用 `toLowerSameLength`(与原串逐码元对齐,
  这类字符取小写的首个字符,'İ' → 'i';大写化才变长的 ß / ẞ / ﬁ 小写时不变)。目录名含 İ 时其下文件按完整文件名能搜到,文件名 /
  目录的命中区段按原串下标(此前整串小写后按原串下标切文件名 → 错位,`İdir/zeta.ts` 搜 `zeta.ts` 无结果)。VSCode scoreFuzzy 对
  文件名单独 toLowerCase(文件名正确),「目录 + 文件名」仍整串小写(目录含 İ 时同样错位);Continuo 两者都对齐。同一口径用于命令面板 /
  大纲过滤 / 工作区符号的 `fuzzyMatchIndices`(此前遇 İ 返回 null:命令面板不高亮、大纲过滤把命中的标题滤掉)与资源管理器树内查找
- 粘贴绝对路径(全路径一致,最高分):磁盘名是 NFD 的文件按 NFC 比(查询已归一成 NFC),NFC / NFD 写法的路径都命中;打开仍用磁盘原样路径
- 有查询时最多列出 512 个分数最高的结果(VSCode `AnythingQuickAccessProvider.MAX_RESULTS` + `arrays.top`,免对数万条全排序)

## 命令面板

VSCode 命令面板不用 fuzzyScorer,而是 `or(matchesBaseContiguousSubString, matchesWords)`(按词首匹配、查询里的空格匹配
目标里的任意分隔符,不按空格拆段)。Continuo 命令面板的子序列匹配里空格同样匹配标题中的空格(`quick open` 命中
「Quick Open」类命令),本轮不替换。匹配对象同 VSCode 是显示的 label「分类: 标题」(冒号也可输入);排序上 VSCode 过滤后
不按分数,而是最近使用(`commandsHistory.peek`)优先、其余按 label —— Continuo 同样最近执行过的在前,其余保留子序列分数顺序
(子序列匹配比 VSCode 按词匹配宽松,按分数排更稳妥,见 `command-palette`)。

- 已知取舍(第 151 轮记录):每次按键在界面线程对全部候选同步打分,无去抖。普通大仓库(5 万条)单次几十到四百毫秒;只有数万个 200+ 字符且与查询高度重合的文件名才会超过 1 秒。
