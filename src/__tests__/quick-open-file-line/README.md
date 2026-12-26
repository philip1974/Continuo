# Quick Open(⌘P)支持 `文件名:行号`

对齐 VSCode Quick Open(`extractRangeFromFilter`):查询末尾带行列时,先剥掉行列再匹配文件,打开选中的文件后跳到该行。此前输入
`long.ts:200` 拿整串做模糊匹配 →「No matching files」。

## 行为

1. **格式**(照抄 VSCode `LINE_COLON_PATTERN`):`file:行`、`file:行:列`、`file#行`、`file(行)`、`file(行,列)`、`file (行)`、
   `file:line 行`、`file:行-行`(范围只取起点)。只有分隔符没有数字(`file:` / `file#`)→ 第 1 行(VSCode 同);行号 0 视为第 1 行;
   行缺省、只给了列(`file:,5` / `file::5`)→ 第 1 行、不读列(VSCode 行号是数字才读列)。
   以 `:` 开头仍是「转到行」模式(见 `editor-goto-line`);剥掉行列后为空 → 不当作文件查询。
2. **匹配与显示**:列表按剥掉行列的部分做模糊匹配与高亮(`long.ts:200` 列出 long.ts)。
3. **打开**:Enter / 点击 → 打开文件并把光标移到该行(列),该行居中;Markdown 编辑 / 预览按源码行定位 —— 与「在文件中查找」打开结果
   同一入口(`openFileInEditor`)。行 / 列超出文档 → 夹到文档范围(行 → 文档末尾，即最后一行行尾，VSCode 带 selection 打开由
   `TextModel._validatePosition` 校正;列 → 行尾;`validateDocumentPosition`,搜索结果 / 后退同;Markdown 按源码行)。插件 API `editor.openFile` 不夹取,越界仍报 `line-out-of-range`。
4. **导航历史**:只记一条(目标位置),后退一次即回到来处(程序化定位,见 `editor-navigation-history` 第 2 条)。
5. 不带行列的查询照旧:打开文件,不改光标位置(恢复上次的视图状态)。
6. **编辑器历史里的无标题编辑器**(`untitled:…`,见 `quick-open-recent`):带行列(`无标题-2:3`;Enter / 点击 / ⌘Enter / ⌥Enter
   侧边打开)→ 切到(或在侧边组打开)该 tab 并定位,越界同样夹取 —— VSCode 同:历史里的 untitled 编辑器带 selection 打开。
   `untitled:` 不是磁盘路径,经 `openUntitledInEditor`,不进 `openFileInEditor`(插件 API 契约只收绝对路径)。
   **刻意差异**:未保存的搜索编辑器(`untitled:Search-N`)带行列只切换、不定位(Continuo 搜索编辑器没有可定位的文本视图,⌃G 同样
   不支持;VSCode 会在其文本里定位)。弹窗打开期间该 tab 已被关掉 → 「打开失败 …：找不到文件」(不读盘)。
7. `INVALID_PATH`(插件 API / 转到定义等收到非绝对路径)的原因按界面语言显示(`errors.INVALID_PATH`,三语),不再露英文原文。
8. **非 UTF-8 / 二进制 / 过大**(`gbk.txt:2` 等)与不带行号打开一致:不是 UTF-8 → 编码选择器,选定后按该编码打开并定位到该行;
   二进制 / 过大 → 按界面语言提示原因(见 `editor-text-encoding`「打开并定位」;e2e `quick-open-file-line.spec.ts`)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/quick-open/goto-line.ts` | `parseFileLineQuery`:剥出文件查询与行列;`clampGotoLine` / `textGotoLineDoc`:夹取 |
| `src/plugins/quick-open/QuickOpenModal.tsx` | 按剥掉后的查询匹配;带行列时经 `openFileInEditor(…, { clampToDocument: true })` 打开并定位 |
| `src/plugins/co-app.ts` | `openFileInEditor` 的 `clampToDocument`:CodeMirror 按视图文档、Markdown 按标签源码夹取;`openUntitledInEditor`:已开无标题 tab 切换并定位 |

## 规范

- `quick-open-file-line.spec.tsx`
- `open-clamp-markdown.spec.ts`:Markdown 按源码行夹取;插件 API 不夹取
- `quick-open-follow-after-typing-reset.spec.tsx`(边界审计第 221 轮):↓ 选过文件后又输入(补 `:行号`、尾随空格,归一后的查询不变)、
  选中项回到第一项 → 算作没选过,之后重扫排到最前的成为默认选中(c2e8beaf5 曾把这种重置记成「选过」,一直跟着旧的第一项)。
- `quick-open-follow-selection-source.spec.tsx`(边界审计第 222 轮):跟随按选中项来源判 —— hook 收输入原文(不是去掉 `:行号` / 首尾空白的
  查询):任何输入都把选中项重置为没选过(跟随到第一项后再补 `:行号` 也是);查询没变时下标变化即用户移动,↑ 回到第一项也算选过、重排后保持
  (40bfd30aa 只看下标,两种情况都判反)。命令面板同。
