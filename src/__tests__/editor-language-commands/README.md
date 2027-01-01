# 语言功能类编辑器命令:格式化 / 重命名 / 转到定义 / 快速修复 / 下一个问题 / 触发建议 / 扩展·收缩选区

VSCode 迁移用户在代码编辑器(CodeEditor)里按 ⌥⇧F、F2、F12、⌘.、F8 静默无反应;⌘I 做的是 CodeMirror 的「扩展到父语法节点」
而不是 VSCode 的触发建议。对齐 VSCode 的命令 id、英文标题与默认键,经命令注册表分发(条件 `editorTextFocus`,快捷键页可改键 /
解绑),作用于触发窗口活动编辑器组的文本编辑器(同 `editor-text-commands`)。

| id | 标题 | mac | Windows / Linux |
|---|---|---|---|
| `editor.action.formatDocument` | Format Document | ⇧⌥F | Shift+Alt+F |
| `editor.action.rename` | Rename Symbol | F2 | F2 |
| `editor.action.revealDefinition` | Go to Definition | F12 | F12 |
| `editor.action.quickFix` | Quick Fix… | ⌘. | Ctrl+. |
| `editor.action.marker.nextInFiles` | Go to Next Problem in Files (Error, Warning, Info) | F8 | F8 |
| `editor.action.triggerSuggest` | Trigger Suggest | ⌃Space(另有 ⌥Esc、⌘I) | Ctrl+Space(另有 Ctrl+I) |
| `editor.action.smartSelect.expand` | Expand Selection | ⌃⇧⌘→(另有 ⌃⇧→) | Shift+Alt+→ |
| `editor.action.smartSelect.shrink` | Shrink Selection | ⌃⇧⌘←(另有 ⌃⇧←) | Shift+Alt+← |

1. **格式化文档**:
   - JSON(`.json` / `.jsonc` / `.json5`,语言为 JSON 的文件):`{` / `[` 后换行缩进一层、`,` 后换行、`:` 后一个空格、空对象 /
     空数组写成 `{}` / `[]`;一层缩进取编辑器当前缩进单位(CodeMirror `indentUnit`,随文件缩进 / 设置)。只重排空白:数字、字符串
     逐字符保留(`1.0`、`é`、超出双精度的大整数、重复键都不变),注释(jsonc)保留在原处,行尾注释仍在同一行;文末换行有则
     保留、无则不加。一次撤销恢复原文;按行级差异 + 行内字符差异只替换真正变化的各处(多段修改,VSCode `computeMoreMinimalEdits`),
     几乎每行都改时光标仍留在原内容处、不被甩到文首 / 文末;同一文件在另一编辑器组的光标与视口也保持在原内容处。原文或格式化结果超过 10 万字符 → 不求细粒度差异,单段
     替换(去公共前后缀;VSCode `editorWebWorker.ts` `_diffLimit`;第 263 轮,此前 2.3 MB JSON 约 22 万段,格式化 / 撤销明显变慢)。
     已格式化 → 不产生修改。
   - 尾逗号(`{"a": 1,}`、`[1, 2,]`,tsconfig.json / settings.json 等 jsonc 常见)→ 照常格式化,尾逗号**原样保留**(VSCode JSON 格式化
     用 jsonc-parser `format`,只按 token 排版、不删尾逗号;`.json` 与 `.jsonc` 一样,`.json` 里 VSCode 另有「Trailing comma」诊断)。
   - JSON 语法错误(注释与尾逗号之外的错误,如缺逗号、连续逗号、`[,]`、未闭合)→ 提示「无法格式化:此 JSON 文档有语法错误,文档未改动」,
     **不改文档**(VSCode 的 token 排版对这些也会尝试排版,这里保守不改)。
   - 其它语言 → 提示 VSCode 的「There is no formatter for '<语言>' files installed.」(中文「此语言暂无格式化程序」;语言名为
     CodeMirror 语言名,纯文本为 `plaintext`)。只读文档不做。
2. **重命名 / 转到定义 / 快速修复**:TS / JS 文件的转到定义接语言服务(见 `src/__tests__/editor-go-to-definition/`);其余没有语言服务
   → 按 VSCode 无结果时的文案提示,不再静默:F2「Rename Symbol: No result.」、
   F12「No definition found for '<光标处单词>'」(不在单词上「No definition found」)、⌘.「No code actions available」。
3. **下一个问题**(F8):跳到下一个诊断(CodeMirror lint,⇧⌘M 打开的诊断面板同源);没有诊断 → 提示「No problems have been
   detected in the workspace.」。
4. **触发建议**:⌃Space / ⌘I(mac 另有 ⌥Esc)打开补全列表(CodeMirror 补全)。⌘I 不再是「扩展到父语法节点」。⌃Space 同时仍在
   CodeMirror 补全自带的键表里(同一命令,补全扩展的键表随补全开关,不单独拆;改键 / 解绑只影响 ⌘I / ⌥Esc)。
5. **扩展 / 收缩选区**(VSCode smartSelect):第一次扩展时按光标位置算出由小到大的候选序列,扩展 / 收缩在序列里前后移动(收缩
   可连续退回到最初的选区);期间光标 / 选区被别的操作改变或文档被编辑 → 序列作废,收缩无效果(VSCode 同)。多光标时主光标始终是开始时那个
   (选区扩展到相邻合并再缩回也不换;此前缩回后主光标换成了第一个)。候选照 VSCode
   `provideSelectionRanges` 合并:
   - 单词(总有):子词(camelCase / snake_case / kebab-case 的一段,`editor.smartSelect.selectSubwords` 默认开)→ 单词(VSCode
     默认 wordDefinition)→ 全是空白的行 → 整个文档。第一步总是(子)单词:字符串 `'hel|lo world'` 先选 `hello`,注释里先选单词;光标贴在标识符末尾、后面紧跟括号
     (`fooBar|(a, b)`)同样先 `Bar` → `fooBar`(第 84 轮前直接选中 `(a, b)`,单词两级到不了);
   - 括号:包住光标的每对 `()` `[]` `{}` 先选内部、再连括号(`foo(barBaz, qux)` 依次 `bar` → `barBaz` → `barBaz, qux` →
     `(barBaz, qux)`);多行括号再加「括号所在行首个非空白起 / 行首起」(左括号独占一行且与上一行首个非空白同列时从上一行起,
     上一行只有一个字符也算);非代码区间里的括号一律不算(VSCode `ignoreBracketsInToken`:String / Comment / RegEx),光标所在的
     也一样(`log("see (de|tails", x)` 依次 `details` → `see (details` → `"see (details"` → `"see (details", x`)。非代码区间 =
     字符串、注释、正则(`f(/\)/, x|y)` 照常有「括号内部」)、带引号的键(JSON 键 `{"f(": 1, "g)": 2}`、YAML 带引号的键:VSCode
     键的作用域含 string)、Markdown 行内代码(`` a (b `)` c|d) `` 依次 `cd` → `` b `)` cd `` → `` (b `)` cd) ``;VSCode
     `markup.inline.raw.string`);按语法节点实例判断(高亮规则看上下文:YAML 带引号的标量作键是 propertyName、作值是 string,
     只按命中的规则缓存结论、不按节点类型,与先打开哪个文档无关:先见过带引号的键,未闭合的带引号值 `v: "a)` 仍是字符串;由
     `language-commands.spec.ts` 的「先见过带引号的键,未闭合的带引号值仍是字符串」与「非代码判定按节点实例的高亮规则,不按节点
     类型缓存」(合成语法,键先 / 值先两种顺序)守护);Shell / Ruby 等旧式模式同样认得;模板 / 格式化字符串的插值(`${…}`)是代码,其中括号照常配对。
     转到括号(`editor-text-commands`)与旧式模式括号着色共用同一判定(`codemirror-non-code.ts`)。纯文本(无语言)也能扩展
     (单词 → 括号 → 整个文档);多光标第一次扩展共享一次括号扫描(22 万字符、1000 个光标不卡);
   - 语法树(代替各语言的选区提供者):包住光标的语法节点,字符串类节点(高亮标签 string、名称含 String,或首尾同一引号且带非正文
     高亮标签的叶子记号,如 JSON 键、YAML 带引号的键;HTML 属性值是 string)另加引号内部;首尾碰巧是引号的普通文字(Markdown
     段落、HTML 正文 `'Tis said and 'twas'`)没有这一级(VSCode 同);标点 / 关键字等记号只在光标严格在其内部时算;
   - 候选只取逐层严格包含的;跨行时补「去首尾空白的整行 / 整行」两级(`selectLeadingAndTrailingWhitespace` 默认开);只取包含
     整个当前选区的候选。
   刻意差异:单词按 VSCode 默认 wordDefinition(各语言自己的 wordPattern 未移植);括号只认 `()` `[]` `{}`;层级随 CodeMirror 语法
   树(VSCode 由 TS 等语言服务给),有语言时也加括号候选(VSCode 只在无语言提供者时加)。
   CodeMirror 自带的「按语法选择」(mac ⌃⇧← / ⌃⇧→,
   其它 ⇧Alt+← / ⇧Alt+→)从键表去掉,这些键归扩展 / 收缩;「按语法跳」(mac ⌃← / ⌃→)保留(见 `editor-navigation-history`)。
6. **诊断面板**(⇧⌘M / Ctrl+Shift+M,CodeMirror lint 面板;代码编辑器与 Markdown 代码块):
   - 打开时诊断列表获焦;列表获焦画焦点环(1px `--md-focus-ring`,内嵌,同 VSCode 列表获焦 focusBorder)。用 `:focus` 而非
     `:focus-visible`:列表由 `openLintPanel` 程序化聚焦,`:focus-visible` 是否命中取决于浏览器启发式,列表获焦即须可见。
     Markdown 代码块里键盘回到列表(Tab 到 × 再 ⇧Tab)同样内嵌:`milkdown-font-override.css` 正文可聚焦元素的外扩焦点环规则排除该列表
     (排除不加特异性,高对比度 2px 规则照常)。× 按钮键盘焦点环在代码编辑器与 Markdown 代码块同为 2px(该排除覆盖面板内全部元素)。
   - 关闭后焦点回到编辑器正文:点「×」(鼠标,或 Tab 到按钮后 Space / Enter)、Esc、列表获焦时再按 ⇧⌘M(VSCode 问题面板
     获焦时 ⇧⌘M 关闭面板、关闭面板聚焦活动编辑器;CodeMirror 的关闭按钮原本不聚焦编辑器,焦点丢到 body)。
   - 面板开着而焦点在编辑器 → ⇧⌘M 聚焦列表、不关闭(VSCode 问题面板可见未获焦时 ⇧⌘M 聚焦它)。
   - info 诊断(含空状态「No diagnostics」行)左侧竖条用 `--md-info`(CodeMirror 写死 `#999`)。
   刻意差异:⇧⌘M 不进命令注册表(快捷键页不可改):VSCode 的 ⇧⌘M 是工作台「问题」视图 `workbench.actions.view.problems`,
   Continuo 没有问题视图;这里是每个编辑器自己的 CodeMirror 面板,按键在面板列表里(不满足 `editorTextFocus`),经注册表分发需另加
   焦点上下文。空状态保留竖条(VSCode 问题视图空状态只有文字;CodeMirror 空状态行与诊断行同一结构,不单独去掉)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/editor-text-commands.ts` | 命令表(id / 标题 / 默认键 / 附加默认键) |
| `src/panels/Editor/codemirror-language-commands.ts` | 各命令的 CodeMirror 实现、提示 |
| `src/panels/Editor/codemirror-smart-select.ts` | 扩展 / 收缩选区的候选序列(移植 VSCode smartSelect / wordSelections / bracketSelections) |
| `src/panels/Editor/codemirror-non-code.ts` | 非代码区间 / 字符串类节点判定(扩展选区、转到括号、旧式模式括号着色共用) |
| `src/panels/Editor/json-format.ts` | 只改空白的 JSON 格式化(纯函数) |
| `src/panels/Editor/codemirror-basic-setup.ts` | 键表去掉 ⌘I / F8 / 按语法选择 |
| `src/panels/Editor/codemirror-lint-panel.ts` | 诊断面板关闭后聚焦编辑器、列表获焦时 ⇧⌘M 关闭 |
| `src/panels/Editor/code-editor-theme.ts` | 诊断列表焦点环、info 竖条色 |

## 规范

- `json-format.spec.ts`:格式化输出、字面量 / 注释保留、缩进单位、文末换行、尾逗号保留、语法错误
- `language-commands.spec.ts`:命令键位(含附加默认键)、格式化在编辑器上的效果与撤销、各提示、键表去掉的键、扩展 / 收缩选区(语法节点、字符串里先单词再引号内部、注释里先单词、子词 → 括号内部 → 连括号、
  字符串 / 注释里的括号不配对(含光标所在字符串、旧式模式 Shell、模板插值照常配对)、正则 / JSON 带引号的键 / Markdown 行内代码里的括号
  不配对、YAML 带引号的键与值(同一进程先后两个文档,与打开顺序无关;先见过带引号的键,未闭合的带引号值里的括号仍不配对)、
  同类型节点按上下文分别判断(合成语法,键先 / 值先两种顺序)、JSON 键 / HTML 属性值的引号内部、首尾是引号的普通文字没有
  引号内部、上一行单字符时
  「从上一行起」一级、多光标共享扫描的耗时、纯文本)
- `lint-panel.spec.ts`:诊断面板点 × / ⇧⌘M / Esc 关闭后焦点回编辑器、编辑器获焦时 ⇧⌘M 聚焦列表、列表焦点环与 info 竖条样式
