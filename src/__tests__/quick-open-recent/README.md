# Quick Open「最近打开」(VSCode 对齐)

VSCode 的 Quick Open(⌘P)在查询为空时先列编辑器历史(HistoryService,按工作区持久化、跨重启),首项右侧标
「recently opened」;有查询时历史项按匹配度与文件结果一同排序并优先。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/quick-open/recent-files.ts` | 按工作区根记最近打开的文件(localStorage)、记录点订阅、`orderByRecent` |
| `src/plugins/quick-open/QuickOpenModal.tsx` | 空查询最近项置顶 + 「最近打开」标签 + 分隔线;有查询同分优先 |

## 行为(`quick-open-recent.spec.tsx`)

### 记录
- 记录点 = 用户激活编辑器 tab(打开 / 切换,editorFocusPulse 递增);会话恢复(requestFocus:false)不记
- 工作区外的文件同样记(VSCode 编辑器历史不限工作区);无标题 / 未保存搜索编辑器不记(只在打开着时列出);最近在前,重复项移到最前
- 未打开文件夹:记在本窗口内存(`recentFilesFor(null)`,不持久化、不跨窗口 —— VSCode 空窗口的历史只属于该窗口)
- 每个工作区 ≤ 50 条,≤ 20 个工作区(最久未用的工作区先淘汰)
- localStorage `continuo:quick-open:recent`,形态 `[{ root, paths }]`;读回逐项校验(非字符串 / 超长路径丢弃)、解析前原始串
  上限 1 MiB;读写异常(畸形 JSON / 配额 / 不可用)不抛,当空列表

### 改名 / 移动 / 删除(VSCode `HistoryService.moveInHistory` / `remove`)
- 订阅编辑器 store 的路径变更通知(资源管理器改名 / 移动 / 删除 / 撤销、已打开 tab 的外部删除确认 —— tab 保留并标记已删除,文件之后重新出现、tab 再次激活即重新记入):旧路径(目录则其下全部,同前缀兄弟
  目录不受影响)**原位**改写为新路径,保持顺序;改写后与已有项重复 → 保留靠前的一条;删除 → 移除。改名后开着的 tab 不再
  从「最近打开」消失。取舍:VSCode 把移动后的文件重新置顶,这里保持原位(移动不是「打开」)。

### 列表
- 编辑器历史 = 最近记录 + 当前打开的 tab(会话恢复的 tab 不在记录里,接在后面),与扫描结果合并去重(VSCode
  `getEditorHistoryPicks` + 文件结果排除已在历史里的)
- 空查询:编辑器历史按最近顺序排最前,首行标「最近打开」(三语),其余文件按原顺序在后、首行上方分隔线
- 不在扫描结果里的历史项:工作区外的文件照列,行描述 / title 为绝对路径(VSCode label 规则;刻意差异:renderer 拿不到主目录,
  不做 `~` 缩写,与「打开最近」一致);打开着的无标题编辑器按 tab 显示名列出,Enter 切到该 tab(带行号 `无标题-2:3` 切过去并定位,见
  `quick-open-file-line` 第 6 条);工作区内的只在打开着时列
  (扫描未完成 / 被忽略的已开文件),否则视为已删除不显示(刻意差异:VSCode 历史不依赖扫描,已关闭的被忽略文件也会列出)
- 扫描中:编辑器历史有(匹配)项时先列出,否则显示「扫描中…」;扫描失败时历史项照列,失败提示与重试附在列表下方
- 有查询:按 VSCode 文件打分排序(`quick-open-fuzzy-score`),分数相同时最近项优先(VSCode 历史加权的简化);不显示标签

## 端到端
- `tests/e2e/quick-open-recent.spec.ts`:打开两个文件后 ⌘P 空查询,最近打开的排最前并带标签;「打开文件…」打开工作区外的文件后
  ⌘P 可搜到(有文件夹 / 无文件夹两种)

- 最近记录里的文件打开时已不存在(工作区外的历史条目被外部删除;第 142 轮):提示之余从最近记录移除,不再每次排在最前(VSCode:打开失败的编辑器从历史移除)。只对「找不到文件」这么做,权限 / 过大 / 编码等失败不移除。
- `linux-recent-no-unicode-fold.spec.ts`(边界审计第 263 轮):Linux / Windows 上最近项的 NFC 兜底不把只差规范化的另一个文件当成最近
  打开(NFC 兜底只在 macOS,见 nfcOnMac)。
- `windows-recent-case-insensitive.spec.ts`(边界审计第 264 轮):Windows 上最近项与扫描结果只差大小写(盘符 `c:` / `C:`、文件名)→ 仍是
  同一个最近文件,不丢失也不重复列出(兜底索引与 pathEquals 同口径)。
- `windows-recent-outside-root-case-duplicate.spec.ts`(边界审计第 265 轮):工作区外的同一文件以两种写法记进最近(Windows 大小写 /
  macOS NFC·NFD)→ ⌘P 只列一条(按同一身份键去重)。
- `open-tab-other-spelling-not-hidden.spec.ts`(边界审计第 266 轮):前一种写法的最近项合成不出(已关闭、不在扫描结果里)时,同一文件
  此刻开着的另一种写法照常列出(只在给出了项时才占住身份键)。
