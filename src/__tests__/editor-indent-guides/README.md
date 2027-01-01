# 缩进参考线(editor.guides.indentation)

第五十三轮审计 1:代码编辑器没有缩进参考线。VSCode `editor.guides.indentation` 默认 `true`(每一级缩进画一条竖线),
`editor.guides.highlightActiveIndentation` 默认 `true`(光标所在块的那一条高亮);对 Markdown 没有语言级覆盖。

1. **默认开**:代码编辑器与 Markdown 源码模式里,有缩进的行在每一级缩进列的左边缘画 1px 竖线(VSCode indentGuides:
   left = 缩进列 × 空格宽);顶格行不画。空行延续上下文的缩进(块中间的空行不断线)。
2. **按文档缩进计级**:级宽 = 文档的缩进单位(打开时按内容推断 / 设置,见 `editor-indentation`;状态栏改缩进即时重算),
   tab 按 tabSize 折算列。2 空格文件里缩 2 格就是一级。
   第 295 轮 B 组:条数照 VSCode `getLinesIndentGuides`(`guidesTextModelPart.ts`)—— 有内容的行 ⌈缩进列 ÷ 级宽⌉(4 空格
   文件里 JSDoc ` * doc` 5 列 → 两条;tab 文件 `\t  z();` 6 列 → 两条;此前向下取整只一条)。空白行按上下最近的内容行
   (`_getIndentLevelForWhitespaceLine`):文件头 / 尾的空行 0 条;上浅于下 → 1 + ⌊上 ÷ 级宽⌋;相等 → ⌈下 ÷ 级宽⌉;上深于下 →
   offSide 语言(VSCode language-configuration `folding.offSide`:Python / YAML / Markdown / CoffeeScript / Pug / Clojure / F# / SQL,
   与缩进折叠共用 `vscode-language-config`)⌈下 ÷ 级宽⌉,其它 1 + ⌊下 ÷ 级宽⌋。Python 两个方法之间的空行一条(此前沿用上一行
   两条),文件末尾空行不画(此前两条)。
3. **当前块高亮**:光标所在块的那一级用 `--md-indent-guide-active`,其余用 `--md-indent-guide`(VSCode
   `editorIndentGuide.background1` / `activeBackground1`;亮 / 暗都给值,`theme.css`)。光标移动随之更新。
4. **设置 `editor.guides.indentation`**(编辑器 → 外观,布尔,默认开;三语说明照 VSCode「Controls whether the editor should
   render indent guides.」/「控制编辑器是否显示缩进参考线。」/「편집기에서 들여쓰기 가이드를 렌더링할지 여부를 제어합니다.」)。
   改设置即时生效(Compartment 重配置,不重建编辑器、不丢光标 / 撤销历史)。
5. **大文件**:只为可见行生成行装饰(当前块与绘制移植自 `@replit/codemirror-indentation-markers`,MIT;该库的级数规则
   不可配置,已改为移植后自带,不再依赖),不随文件行数变慢;e2e 量 10 万行与
   2 MB 单行 minified 文件的打开 / 滚动 / 输入耗时与关掉设置时对比。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/codemirror-editor-guides.ts` | `indentGuides`(条数 `linesIndentGuides` + 当前块 + 绘制 + 颜色 token + 列边缘对齐)、`editorGuides(opts)` |
| `src/panels/Editor/codemirror-language-config.ts` | `indentLevel`(VSCode computeIndentLevel)、`isOffSide`(当前语言 folding.offSide) |
| `src/panels/Editor/CodeEditor.tsx` | 挂载与热切(与 `editor.occurrencesHighlight` 同一个 Compartment) |
| `src/plugins/settings/core-setting-specs.ts` / `src/core-plugins/EditorTabPlugin.ts` | `EDITOR_GUIDES_INDENTATION` 定义与注册 |
| `src/styles/theme.css` | `--md-indent-guide` / `--md-indent-guide-active`(`:root` 与 `.dark`) |

## 规范

- `indent-guides.spec.tsx`:默认开 / 顶格不画、按文档缩进计级(2 空格 / tab)、条数向上取整(JSDoc 5 列 / tab + 2 空格)、
  空白行规则(文件头尾、非 offSide 块中空行、Python / YAML offSide)、当前块高亮随光标、Markdown 源码模式、设置热切、
  颜色 token(亮 / 暗)、设置项注册与三语
- e2e `tests/e2e/editor-indent-guides.spec.ts`:真实渲染的竖线位置对齐缩进列、当前块颜色不同;各行参考线条数(JSDoc 5 列两条、
  Python 方法间空行一条、文件末尾空行不画);大文件性能

- 空白行找上下内容行有上限(第 166 轮):空白行的参考线取上下最近有内容行的缩进,原先无上限地扫(几百万行连续空行的文档里每次滚动 / 按键扫到文档尽头,800 万行约 2 秒);现在各最多找 1 万行,找不到按没有处理。

- 当前块高亮只在相邻行**恰好深一级**时换到那一块(先看下一行,否则看上一行;VSCode getActiveIndentGuide);下一行深两级以上(续行对齐 / 悬挂缩进)按本行级数向上下延伸 —— 此前只要更深就换,高亮落在续行那一级。(边界审计第 344 轮,`active-guide-next-line-deeper-by-more-than-one-level.spec.tsx`)

- 当前块按文档的级数算,折叠里的行也参与(VSCode 用未折叠的模型):光标在折叠起来的块首行上,当前块是被折起的块体,看得见的行都不高亮(此前看不到隐藏行,把上一块的块尾当成当前块)。(边界审计第 345 轮,`active-guide-folded-header-line.spec.tsx`)

- 折叠里的行级数在第一次用到时按可视首行到末行(含光标上下各一行)整段一次算出 —— 第 345 轮按 256 行分批,每批的空行都重新上下扫最多 10000 行,大折叠 + 长空行段时光标换行读行次数平方级。(边界审计第 346 轮,`active-guide-folded-blank-runs-linear.spec.ts`)

- 折叠里的行级数改为按走的方向成段算、每段长度翻倍(第 346 轮一次算整段,光标在 0 级折叠首行、走一步就停时也读完整个折叠);当前块向上 / 向下最多延伸到离光标 50000 行(VSCode getActiveIndentGuide 的 distance > 50000,折叠里的行也计入)。(边界审计第 347 轮,`active-guide-folded-header-level-zero-no-hidden-scan.spec.ts`、`active-guide-scan-cap-50000-lines.spec.ts`)
