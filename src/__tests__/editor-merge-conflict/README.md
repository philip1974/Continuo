# editor-merge-conflict(编辑器内合并冲突:着色 + 接受动作 + 命令)

对齐 VSCode 内置 `extensions/merge-conflict`(`mergeConflictParser.ts` / `documentMergeConflict.ts` / `mergeDecorator.ts` /
`codelensProvider.ts` / `commandHandler.ts` / `documentTracker.ts`,颜色 `src/vs/platform/theme/common/colors/editorColors.ts` 的
`merge.*`)。代码编辑器、纯文本与 Markdown 源码模式(都是 CodeMirror `CodeEditor`)生效。

## 模块

| 文件 | 职责 |
|---|---|
| `src/lib/merge-conflict-markers.ts` | 冲突标记识别(与 Markdown 冲突锁源码模式共用;VSCode `scanDocument` 规则) |
| `src/panels/Editor/codemirror-merge-conflict.ts` | 区间换算、接受语义、增量重扫、装饰 / CodeLens、命令实现 |
| `src/panels/Editor/editor-text-commands.ts` / `codemirror-text-commands.ts` | 命令登记(命令面板)与执行 |
| `src/plugins/settings/core-setting-specs.ts` | `merge-conflict.codeLens.enabled` / `merge-conflict.decorators.enabled`(默认开,三语) |
| `src/styles/theme.css` | `--md-merge-*`(四套主题) |

## 行为

### 识别与区间(`merge-conflict-model.spec.ts`)
- 行首 `<<<<<<<` 开始、块内分隔线前行首 `|||||||` 为共同祖先(diff3,可多个)、整行 `=======` 分隔、行首 `>>>>>>>` 结束;没有分隔线不算
- `range` = `<<<<<<<` 行首到 `>>>>>>>` 行含换行;各区段内容 = 标记行换行之后到下一标记行行首

### 接受(VSCode `applyEdit`)
- 当前 / 传入:整块替换成该侧内容;该侧只剩一个换行 → 整块删掉;两者 = 当前 + 传入;共同祖先丢弃
- 一次事务,一步撤销(`isolateHistory`,不与前后的输入合并)

### 增量
- 无冲突的文档:单处、≤ 256 字符、无换行的改动且附近没有凑出 `<<<<<<<` / `>>>>>>>`(VSCode `mayHaveAddedConflict`)→ 不重扫。只限连标记都没有(不同时含 `<<<<<<<` 与 `>>>>>>>`,VSCode `containsConflict`)的文档;有标记但没成块的(分隔线少个 `=`、被嵌套标记打断)照常重扫,补全分隔线 / 撤销后冲突出现
- Continuo 增补:改动前后涉及的行都不是(也不像)标记行 → 扫描结果不变,只平移位置(有冲突的大文件逐键输入、回车不整篇重扫;
  涉及超过 2000 行即整篇重扫)。随机编辑序列下增量结果恒等于整篇重扫
- 装饰只建可视范围内的行;CodeLens(块级部件)每个冲突一个
- 性能(e2e,10 万行纯文本,文件开头一个冲突):逐键输入 3.25ms / 次,同大小无冲突文件 3.21ms / 次

### 装饰(`merge-conflict-view.spec.ts`,VSCode `mergeDecorator`)
- 整行底色:当前标记行 / 内容、传入内容 / 标记行、共同祖先标记行 / 内容;分隔线只画边框;标记行文字用正文色,行尾说明
  「(Current Change)」/「(Incoming Change)」(三语)用次要文字色;冲突底色是整行装饰的基底层(background-color,选择器带
  `.cm-line`),当前行与「在选区中查找」的范围是叠在其上的 background-image 覆盖层:光标所在行(有无选区)、冲突块里的查找范围,
  冲突色与覆盖层颜色都可见(见 code-editor-theme、e2e `editor-current-line-fold-controls.spec.ts`)
- `merge-conflict.decorators.enabled` 关 → 着色消失(CodeLens 不受影响);全部解决 → 装饰与 CodeLens 都消失
- 与括号着色、出现处高亮、折叠共存

### CodeLens(VSCode `codelensProvider`)
- 每个冲突首行上方「Accept Current Change | Accept Incoming Change | Accept Both Changes」(三语:接受当前更改 | 接受传入的更改 |
  保留双方更改;현재 변경 사항 수락 | …),点击即接受该冲突;`merge-conflict.codeLens.enabled` 关 → 不显示;只读文档不显示
- 同 VSCode CodeLens 不进 Tab 顺序,`role=button`;键盘用命令
- 点击时编辑器获焦、光标不动(VSCode `mouseHandler`:点 CodeLens 部件 `focusTextArea`):焦点原在资源管理器等处时,随后的 ⌘Z
  撤销的是这次接受,不是资源管理器的文件操作
- 点接受不滚动视图(VSCode `DocumentMergeConflict.commitEdit` 只 `editor.edit`,不 reveal):光标在别处时视图不跳回光标、停在刚点的
  冲突处(第九十轮审计 A);键盘命令 `accept.*`(光标在冲突内)仍把光标带进视野(刻意保留)

### 命令(进命令面板,类别「Merge Conflict / 合并冲突 / 병합 충돌」,VSCode 无默认键 → 不绑键)
- `merge-conflict.accept.current` / `.incoming` / `.both`:光标所在冲突(两端都算);不在冲突内 → 提示「Editor cursor is not within a merge conflict」
- `merge-conflict.accept.all-current` / `all-incoming` / `all-both`:一次编辑接受全部;没有冲突 → 「No merge conflicts found in this file」
- `merge-conflict.next` / `previous`:光标移到冲突首行,越过光标所在冲突,到头循环;只有一个且光标在其中 → 「No other merge conflicts within this file」
- 滚动照 VSCode `commandHandler.navigate` 的 `revealRange(conflict.range, Default)`(viewLines `_computeScrollTopToRevealRange` Simple):
  目标冲突整块已在可视区内 → 不滚动;块比可视区高或在上方 → 顶部对齐;在下方 → 最小滚动到底部对齐、其下多留一行(第 171 轮 B 组,
  此前总把首行滚到正中;`conflictReveal`)。「是否已可见」按整块判断,不计 VSCode 底部那一行余量
- 目标冲突在已折叠区域内:滚动按折叠时的布局算(折叠行已可见 → 不滚),光标移进折叠即展开;展开后光标在视口外 → 滚到视口中央
  (VSCode `FoldingController.revealCursor` 展开后 `revealPositionInCenterIfOutsideViewport`;见 editor-text-commands 第 5 条,
  第 172 轮 A1-1:此前光标停在视口外)

### 颜色(`merge-conflict-colors.spec.ts`)
- 亮 / 暗:VSCode 默认(当前 `#40c8ae`、传入 `#40a6ff` 50% 标记行 / 20% 内容,共同祖先 `#606060` 40% / 16%),内容行(暗色另含标记行)
  透明度按对比度调低:叠底后正文 / 语法色 / 括号色 ≥ 4.5,标记行正文 / 说明文字 ≥ 4.5;`merge.border` 为 null
- 高对比度:VSCode 不铺底(null),标记行 / 分隔线画 `merge.border`(hcDark `#c3df6f` / hcLight `#007acc`,≥ 3);文字 ≥ 7

### 语法高亮(`conflict-syntax-mask.spec.ts`,`codemirror-conflict-mask.ts`)
- Lezer 语法把标记行当代码:JS / TS / JSX / TSX 第一个 `>>>>>>>` 之后全文失去高亮(当 JSX 片段闭合 / 移位运算),YAML / Rust
  同样崩坏(CSS / Python / Go / Java / C++ / PHP / SQL / HTML / XML / JSON 实测不受影响)。代码语言(LR 语法,内置与语言表按需加载的)
  统一包一层解析器:解析器读到的标记行(规则同 `isMergeConflictMarkerLine`:行首 `<<<<<<<` / `|||||||` / `>>>>>>>`、整行 `=======`)
  换成等长空格,文档 / 位置 / 冲突着色 / CodeLens 不变;任意分块输入与整串遮罩一致;增量解析照常复用
- 验收语义(`conflict-syntax-mask-fuzz.spec.ts`:JS / TS / TSX / Python / SQL / PHP / YAML / Rust / CSS / HTML × 随机标签字符 ×
  两种场景混在同一文件,整篇解析与随机编辑后的增量解析):(a) 真冲突(合并的分支名、变基 / 拣选的 `<sha> (任意标题)`、diff3
  `||||||| …`,标签可带引号 / 反引号 / `/*` / `-->`)→ 整行遮,语法树与「删掉标记行」一致(只遮 7 个标记字符时剩下的
  `(Don't drop index)` 让 Python / SQL / PHP / TS 之后整段变成字符串);(b) 冲突示例写在字符串 / 注释里(模板字符串、三引号、
  块注释、HTML 注释,最后一个标记行带结束符)→ 语法树与不遮罩一致
- 判定:标签只含字母、数字、空白与 `._/+@~^:,()#!&-` → 遮(在字符串 / 注释里遮掉也不改变语法树);其余标签的行 → 解析停在该行行首,
  按此时的语法树看行首是否落在字符串 / 注释节点内(高亮标签判定,进入嵌套语言):在 → 不遮,不在 → 遮,再续解析(只依赖其前的
  文本;之前的 `/*` 要靠该行的 `*/` 才成立时按不遮读到的正是闭合后的样子)。首次解析同样适用;增量解析时旧树里在字符串 / 注释内的
  直接不遮,解析完按新树核对,猜错从该行起重判
- 性能(10 万行 TS,文件开头一个冲突,第 60 行逐键输入,含事务):遮罩前 ≈ 235ms / 次(每次重解析到文末),遮罩后 ≈ 0.9ms / 次
  (无冲突同文件 ≈ 0.8ms);整篇首次解析与无冲突相当。前 1400 行 200 个标签带撇号的变基冲突:首次解析多约 0.1s,第 60 行逐键
  输入 ≈ 2.6ms / 次
- Markdown 源码模式不遮(`=======` 是 Setext 下划线);旧式 StreamLanguage 不遮(逐行着色,不受影响)。语言名不变,按语言身份判断的
  代码用 `unmaskedLanguage` 取回原语言(JSX 自动闭合认 `tsxLanguage`)

## 刻意差异
- 不做「比较变更」(`merge-conflict.compare`:需要冲突两侧的 diff 视图)与 `merge-conflict.accept.selection`
- 不做 `autoNavigateNextConflict` / `diffViewPosition` 设置、概览标尺、编辑器标题栏的上一个 / 下一个按钮、SCM 资源右键菜单
- Markdown 编辑 / 预览(Milkdown)不着色;含冲突的 Markdown 本就锁定源码模式

## 规范
- `merge-conflict-model.spec.ts` / `merge-conflict-view.spec.ts` / `merge-conflict-colors.spec.ts` / `conflict-syntax-mask.spec.ts` /
  `conflict-syntax-mask-fuzz.spec.ts`
- e2e:`tests/e2e/editor-merge-conflict.spec.ts`
