# 括号对着色(editor.bracketPairColorization.enabled)

第七十七轮审计 B 组:代码编辑器的括号都是同一种颜色,嵌套层级看不出来。VSCode `editor.bracketPairColorization.enabled` 默认 `true`
(`textModelDefaults.ts`),`independentColorPoolPerBracketType` 默认 `false`;颜色 `editorBracketHighlight.foreground1..6` 里只有 1..3
有色(4..6 默认透明,被过滤)→ 三色循环;配不上对的括号用 `editorBracketHighlight.unexpectedBracket.foreground`
(`colorizedBracketPairsDecorationProvider.ts`、`bracketPairsTree.ts` 的 `collectBrackets`)。

1. **默认开,按层级三色循环**:`( ) [ ] { }` 的层级 = 外面包着的括号对数;一对括号两端同色(`--md-bracket-1..3`),第 4 层回到第 1 色。
2. **字符串 / 注释 / 正则里的括号不算**(VSCode 按 token 类型排除);模板字符串 `${}` 里的代码照常着色。模板字符串插值的 `${` 与 `}`
   本身是一对括号:`${` 两个字符整个着色,与 `}` 同色,插值里的括号层级加一(VSCode `typescript-basics/language-configuration.json`
   的 `brackets` 含 `["${", "}"]`,`package.json` 的 `tokenTypes` 把 `punctuation.definition.template-expression` 设为 `other`,
   括号树照常收集)。SCSS 插值 `#{…}` 只给 `{` `}` 着色(VSCode scss 括号表只有 `{`)。
3. **配不上对**:多出来的右括号、到所在结构结束都没有右括号的左括号用 `--md-bracket-unexpected`(VSCode 同:`isInvalid`
   含未闭合的左括号)。大文件只解析到可视范围后一段时,延伸到已解析末尾的结构里还没配上的左括号按层级着色(不误标)。
4. **只算可视范围**,层级仍按全文结构;范围内的左括号在范围外才闭合仍算配上。超长行(minified)第 10000 列之后不着色(VSCode
   `editor.stopRenderingLineAfter` 默认 10000,之后不渲染文字;横向滚动时省掉每屏上千个着色 span 的重绘)。代码编辑器里含
   ≥ 20000 字符行的文档不挂语法解析(见 `code-editor-language/` 超长行),整篇按纯文本、括号不着色(刻意差异:VSCode 只跳过
   该行的分词,括号照常着色);e2e 的 2 MB 单行 min.js 开 / 关对比因此测的是纯文本路径。
5. **哪些地方**:代码编辑器与冲突比较(共用 basicSetup);Markdown 源码模式正文不着色(VSCode Markdown `colorizedBracketPairs`
   为空)。旧式模式语言(C# / Kotlin / Swift / Ruby / Shell …,语法树扁平)按字符扫描,跳过字符串 / 注释记号;超过 20 万字符不着色。
6. **设置**:`editor.bracketPairColorization.enabled`(编辑器 → 外观,布尔,默认开;三语说明照 VSCode「Controls whether bracket pair
   colorization is enabled or not.」/「控制是否启用括号对着色。」/「대괄호 쌍 색 지정을 사용할지 여부를 제어합니다.」),改设置即时生效。
7. **颜色**:`theme.css` 四套主题都给值 —— 暗色 / 高对比度暗 = VSCode `#ffd700 / #da70d6 / #179fff(HC #87cefa)`,亮色 / 高对比度亮
   = `#0431fa / #319331 / #7b3814`,按对比度门槛加深 / 提亮(亮 / 暗对正文底、当前行、调试执行行 ≥ 4.5,对选区 ≥ 4;高对比度对全部
   文字承载面 ≥ 7,见 `design-system/contrast.spec.ts`、`high-contrast-theme/hc-tokens.spec.ts`)。与括号匹配高亮(底色)、
   出现处高亮、block 光标共存(着色只改文字颜色)。

刻意差异:不提供 `independentColorPoolPerBracketType`;Markdown 源码模式的代码块(源码模式不按代码块语言解析)、HTML `style` 属性里的
内嵌 CSS 不着色;Markdown 编辑模式(Milkdown,相当于 VSCode 的预览)代码块不着色;旧式模式超长文档不着色。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/codemirror-bracket-colorization.ts` | `coloredBrackets(state, from, to)`(语法树 / 旧式模式两条路径)、`bracketPairColorization(opts)` 扩展 |
| `src/panels/Editor/codemirror-basic-setup.ts` | 挂进 basicSetup(代码编辑器、Markdown 源码、冲突比较共用),读设置并订阅变化 |
| `src/plugins/settings/core-setting-specs.ts` / `src/core-plugins/EditorTabPlugin.ts` | `EDITOR_BRACKET_PAIR_COLORIZATION` |
| `src/styles/theme.css` | `--md-bracket-1..3` / `--md-bracket-unexpected`(`:root` / `.dark` / `.hc-black` / `.hc-light`) |

## 规范

- `bracket-colorization.spec.tsx`:层级、字符串 / 注释 / 正则 / 模板字符串、模板插值 `${` `}` 与 SCSS `#{`、不配对、可视范围、未解析完的树、JSON / CSS、旧式模式与长度上限、
  编辑器里三色循环与 unexpected 类、Markdown 源码、设置热切、编辑后重算、token 四套主题、设置项与三语
- e2e `tests/e2e/editor-bracket-colorization.spec.ts`:真实渲染的括号颜色 = 对应 token(含模板插值 `${` `}`),关设置后恢复正文色;
  四套主题截图

- PHP 的两字符记号 `#[`(属性)、`${`(字符串插值)只算其中的 `[` / `{`,与 `]` / `}` 配对(此前不认,`]` / `}` 标成配不上、属性参数括号层级少一层)。(边界审计第 346 轮,`php-two-char-brackets.spec.tsx`)
- 刻意差异:没有右括号的左括号之后的括号层级 —— VSCode 括号树把未闭合的左括号照样当一层(其后的括号层级 + 1);这里按语法树同一父节点内配对,Lezer 错误恢复把后面的括号放进别的子树时层级从 0 重算(`if (a {` 里 `{` 为 0 层,VSCode 为 1 层)。只出现在语法残缺的代码里;改成全文按栈扫描会失去只算可视范围的性能,不改。(边界审计第 346 轮)
