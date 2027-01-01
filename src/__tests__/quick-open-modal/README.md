# QuickOpenModal(VSCode ⌘P 文件搜索)

行为契约:**isOpen=true 时弹 Modal,展示搜索框 + 文件列表;打开/root 切换时异步 walk 工作区。
query 输入用 VSCode 文件打分过滤排序(文件名优先、空格拆段,见 `quick-open-fuzzy-score`);ArrowUp/Down 移 selectedIndex,Enter 调
openFileByPath + close(⌘Enter / ⌥Enter 在侧边打开,见 `open-to-side-from-pickers`)。无 root(未打开文件夹)列出编辑器历史,没有(匹配)时列最近打开的文件夹(见下);扫描中显 spinner(编辑器历史有匹配项时先列出);
列表为空显「工作区无文件」/「无匹配文件」。候选扫描达上限(`QUICK_OPEN_MAX_FILES` = 50000)被截断 → 底部截断提示
「只搜索了前 N 个文件」(有结果与无匹配时都显示)。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/quick-open/QuickOpenModal.tsx` | UI |
| `src/plugins/quick-open/store.ts` | isOpen/query/selectedIndex/results/loading |
| `src/plugins/quick-open/walk-files.ts` | walk(已测) |
| `src/plugins/quick-open/quick-open-filter.ts` | 打分排序(`src/lib/fuzzy-scorer.ts`,见 quick-open-fuzzy-score) |

## 关键行为

### 渲染态

- isOpen=false → Modal 不渲染
- isOpen=true + root=null,无最近文件夹 → 「尚未打开文件夹。」+「打开文件夹」按钮
- 读屏:搜索框旁常驻 polite 结果计数区(`PickerVisibleCount`,见 picker-shared 规则 14):打开即在、扫描结果到达 / 过滤后读
  「N 个结果」,无结果时读当前可见提示(扫描中 / 尚未打开文件夹 / 工作区无文件 / 无匹配文件 / 转到行·符号提示;扫描失败由
  role=alert 播报(alert 只包失败文案,「重试」按钮在 alert 外,按钮文字不读进警报),计数区为空);各空态 / 扫描中 / 截断 / 跳过目录提示只静态显示,不带 role=status

### 未打开文件夹(`quick-open-no-folder.spec.tsx`)

- 同 VSCode 空窗口 ⌘P(`anythingQuickAccess.ts` `getEditorHistoryPicks`):列本窗口的编辑器历史 ——「打开文件…」/ 拖入打开过的
  文件(本窗口内存记录,不持久化)与当前打开的 tab(含无标题编辑器),显示绝对路径,可搜索、高亮、Enter 打开(见
  `quick-open-recent`)。
- 编辑器历史为空或都不匹配时(VSCode 为「没有匹配的结果」),刻意改列最近打开的文件夹(`recentRoots`,同「打开最近」),首行标
 「最近打开的文件夹」,可输入过滤,Enter / 单击经 `openRecentRootOrNotify` 打开并关闭(目录已不存在 → 照常提示)。
- 再没有最近的文件夹 / 都不匹配 →「尚未打开文件夹。」+「打开文件夹」按钮(执行 `workbench.action.files.openFolder`,用词同资源管理器)。
- isOpen=true + root + walk 进行 + results=[] → spinner「扫描中…」
- walk 完成 + results=[] → 「工作区无文件」
- query 过滤后空 + results 非空 → 「无匹配文件」
- 有结果 → ul + li 列出
- results.length ≥ `QUICK_OPEN_MAX_FILES` → 截断提示(静态,三语带上限数;刻意差异:读屏不单独播报,VSCode 无此提示):有结果时在列表下方,**无匹配时也显示**
  (第二十四轮:旧实现只在有结果时提示,截断造成的「无匹配文件」看不出原因);未截断的无匹配只显示「无匹配文件」

### 结果行

- 文件名优先(不收缩,上限 60%);右栏只显示所在目录(relPath 的 dirname,VSCode 同款,不重复文件名),从前截断
- 工作区根下的文件无目录 → 右栏不渲染
- 行与右栏的 title 均为完整相对路径
- 命中字符高亮(VSCode Quick Open:文件名与路径分别高亮):查询能在文件名里命中 → 只高亮文件名;否则按相对路径
  (打分的匹配源)取命中下标,目录段与文件名段各自包 `<mark>`(`PICKER_MATCH_CLASS_NAME`);只为渲染的可见行计算,
  不影响过滤排序;行文本不变

### 选中态

- selectedIndex 行底色为 active(.bg-hover.text-fg)
- 其它 hover 浅色

### 键盘

- ArrowDown → moveSelection(1, filtered.length)
- ArrowUp → moveSelection(-1, filtered.length)
- Enter → openFile(filtered[selectedIndex]) + close

### 点击 li

- openFile + close

### walk 失败

- console.warn + setResults([])
- loading=false
- 列表重排(扫描结果到达 / 后台刷新)而查询没变、用户已移动过选中项 → 选中项跟着原来那个文件;没移动过(第一项)仍选第一项。只在文件搜索模式下跟:`:` / `@` / `#` 模式的选中项属于行 / 符号列表,此时不显示的文件 / 最近文件夹列表变了不动它(边界审计第 120 轮复审)
  (VSCode pickerQuickAccess 慢结果到达时保留活动项，microsoft/vscode#102480;`selection-follows-item.spec.tsx`)。此前只按下标记，
  ↓ 选中的文件被挤走,Enter 打开的是别的文件。
- `no-folder-stale-scan-failed.spec.tsx`(边界审计第 247 轮):未打开文件夹时的快速打开只列编辑器历史,不显示上个工作区留下的「扫描工作区文件失败 /
  重试」(无 root 时复位扫描失败 / 扫描中状态)。
