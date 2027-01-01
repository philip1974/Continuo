# Markdown 源码模式:回车续写列表 / 引用标记

源码模式(CodeMirror)的 Enter / Backspace 用 `@codemirror/lang-markdown` 的 `insertNewlineContinueMarkup` / `deleteMarkupBackward`
(此前经 `markdown()` 默认装上的 `markdownKeymap`;现由 `codemirror-markdown-continue-markup.ts` 以同样的 `Prec.high` 装配,
`markdown({ addKeymap: false })`)。

1. **照常续写**:列表项 / 引用行尾回车 → 新行带上同样的标记(有序列表序号加一,嵌套列表保持缩进);空列表项回车删掉标记。
   GFM 脚注定义(段落)在列表项 / 引用里时,回车照常续写外层的列表 / 引用(`- [^1]: x` → `- `)。
2. **脚注定义里的列表 / 引用不续写**(第 349 轮 A1b,1acfaf1c4 起源码解析把脚注定义当容器块 `FootnoteDefinition` 后的回归):
   光标所在的列表项 / 引用在脚注定义里 → 普通回车(`insertNewlineAndIndent`,沿用本行缩进),不补标记。lang-markdown 续写只认
   引用 / 列表项容器,补不出脚注定义的 4 列续行缩进:此前 `[^1]: - a` 续出第 0 列的 `- `、脚注续行 `    - first` 回车续出第 0 列的
   `- `(micromark 里那是脚注之外的新列表),脚注里的空列表项回车连 4 列缩进一起删掉。现在分别为第 0 列空行(未缩进的下一行是懒续行)、
   `    ` + 光标、`    - ` 保留并在下一行沿用 4 列缩进 —— 同 1acfaf1c4 之前(那时这些位置是段落 / 缩进代码,回车是普通换行)。
3. **退格**:光标紧跟列表 / 引用标记时删一层标记(lang-markdown 原样);脚注里删的只是标记,脚注的续行缩进保留
   (`    - |` → `    |`,`[^1]: - |` → `[^1]: |`)。
4. **列表项的续行**(不是标记行:懒续行,或缩进不到该项正文列的续行)上回车 → 普通换行,新行沿用本行的缩进 / 引用标记
   (`- a` 下一行 `b|` → `b` 保留、新行在第 0 列;`- [ ] buy` 下一行 `  milk|` → 新行 2 列缩进;`> - a` 下一行 `> b|` → 新行 `> `)。
   lang-markdown 6.5.0 拿「本行在标记宽度之后有没有字」判空列表项、不看本行是不是标记行:续行比标记短时整行文字被删(第 80 轮),
   稍长时新行丢缩进 / 引用标记。只由数字 / 标点组成的续行(`42`、`--`)同样
   (正文列之后没字,也会被当成空项)。其余缩进够到正文列的续行、标记行、空列表项仍由 lang-markdown 处理。

## 参考

- `@codemirror/lang-markdown` 6.5.0 `dist/index.js`:`getContext`(自内向外只收 `ListItem` / `Blockquote`,遇 `FencedCode` 停)、
  `insertNewlineContinueMarkupCommand`、`deleteMarkupBackward`、`markdownKeymap`(`markdown()` 里 `Prec.high(keymap.of(markdownKeymap))`)。
- micromark-extension-gfm-footnote:定义续行须比所在容器多缩进 4 列,未缩进的 `- ` / `> ` 行不是续行。
- VSCode `extensions/markdown-basics/language-configuration.json` 无 `onEnterRules`:内置 Markdown 回车不续写列表 / 引用标记。

## 刻意差异

- 脚注定义里的列表 / 引用回车不续写标记(不移植 lang-markdown 的上下文算法补上脚注容器):与 VSCode 一致,也与回归前一致;
  `- [^1]: - a` 回车为第 0 列普通换行(回归前续写外层 `- `)。
- 其余位置仍续写标记(VSCode 不续写;沿用既有源码模式行为)。

## 文件

| 文件 | 作用 |
| --- | --- |
| `src/panels/Editor/codemirror-markdown-continue-markup.ts` | Enter(脚注定义里的列表 / 引用不续写)/ Backspace 键位 |
| `src/panels/Editor/CodeEditor.tsx` | `markdownWithFrontmatter` 装配(`addKeymap: false` + 上述键位) |
| `continue-markup.spec.tsx` | 续写 / 不续写 / 退格 |
| `tests/e2e/markdown-source-mode.spec.ts` | 真机:脚注续行里的列表项回车 |

- 多光标在同一有序列表里回车:各光标都在原文上各自续写(互不改变彼此的上下文),只把编号重排合起来 —— 每处重排给后面的项 +1,新续出的编号也加上其它光标给所在项的增量(不再叠写成 `3. |⏎44. c`)。(边界审计第 319 轮,`ordered-multicursor-renumber.spec.tsx`)
- 续写重排编号位数变化(9 → 10)时,该项正文列之后的续行(子列表 / 段落)跟着移同样列数,仍属于这一项。(边界审计第 319 轮,`ordered-renumber-keeps-nesting.spec.tsx`)
- 列表项 / 引用里的缩进代码块回车:新行沿用本行缩进与引用标记(同顶层缩进代码块),不只补到正文列。(边界审计第 319 轮,`indented-code-in-container-enter.spec.tsx`)

- 第 319 轮修复的自修回归 / 修得不全:多光标逐个续写改为都在原文上续写(前一处新插的行不再改变后一处的归属;每步不再重新解析,大文档 / 上千光标照常续写);列表项标记行本身是缩进代码(`-     code|`)照常续出标记;重排移列按列宽算行首(制表符缩进、引用里的子列表也跟着移)。(边界审计第 320 轮,`item-marker-line-indented-code-enter.spec.tsx`、`multicursor-enter-per-line-context.spec.tsx`、`multicursor-enter-slow-parse.spec.tsx`、`ordered-renumber-tab-and-quote-children.spec.tsx`)

- 第 320 轮「各处增量相加」修得不全:改为结构上下文按原文、编号依次累积 —— 每处在「原文 + 前面各处的编号重排(含位数变化的续行移列)」上续写,重排链在原文不连续处、退出子项空项续出的外层编号都同依次回车。(边界审计第 321 轮,`multicursor-enter-renumber-after-gap.spec.tsx`、`multicursor-exit-nested-item-number.spec.tsx`)

- 第 321 轮「编号依次累积」仍不全(外层位数变化与子项重排合成一段被丢、退出空子项的外层移列算两次、同一项续出的多个新项编号重复)→ 改为:都不涉及有序编号时各处在原文上独立续写(不重新解析);涉及编号时从文档末尾往前逐处续写(同从下往上依次回车,结构上下文在本处之上不受影响)。涉及编号的光标超过 100 个时退回各处独立续写、不重排(编号可能重复,渲染只看首项;避免逐处重新解析的秒级卡顿)。(边界审计第 322 轮,`multicursor-enter-nested-renumber-under-shifted-item.spec.tsx`、`multicursor-exit-nested-under-shifted-item.spec.tsx`、`multicursor-enter-new-items-same-parent.spec.tsx`、`multicursor-enter-many-ordered-cursors-stays-fast.spec.tsx`)

- 第 322 轮逐处续写的自修回归:下方光标续写删到上方光标所在的行尾空白时位置没映射(不续写 / 抛 RangeError)→ 每处位置经已续写各步映射;逐步重新解析赶不上(大文档)时整条不续写 → 退回各处独立续写(标记照常续出,编号不重排)。(边界审计第 323 轮,`multicursor-enter-cursors-in-same-whitespace.spec.tsx`、`multicursor-enter-ordered-slow-parse.spec.tsx`)

- 逐处续写时某处在下方各处续写后已不是续写位置(语法树已就绪)→ 这一处按普通回车(同依次回车),不再整条退回独立续写(那会在同一行叠出两个标记、丢掉编号重排);只有语法树没赶上才退回。(边界审计第 324 轮,`multicursor-enter-fallback-after-step-not-continuation.spec.tsx`)

- 逐处续写的中间步骤也先做单光标回车的判断(懒续行沿用本行前缀、脚注里的列表交给普通回车):下方一处续写后上方光标所在行成了懒续行(`- x⏎1.| |a`)时不再删掉用户写的 `1.`。(边界审计第 325 轮,`multicursor-enter-step-onto-lazy-continuation-line.spec.tsx`)
