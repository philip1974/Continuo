# 括号匹配高亮(editor.matchBrackets)

光标贴着括号时高亮它与配对括号(VSCode `editor.matchBrackets` 默认 `always`,`bracketMatching.ts` 的 `BracketMatchingController`)。
代码编辑器、搜索编辑器、冲突比较共用 basicSetup 里的这一项。

1. **单个括号的配对与 CodeMirror `matchBrackets` 相同**(默认配置):括号 `()[]{}`;语法树括号(JSON / JS 括号节点、
   HTML / JSX 标签等带 `openedBy` / `closedBy` 的节点,标签按 `bracketMatchingHandle` 只高亮标签名)按同层兄弟配对;旧式模式 / 纯文本
   按字符扫描、只认同类记号里的括号、上限 10000 字符;配上用 `cm-matchingBracket`,配不上(含类型不符、未闭合)用 `cm-nonmatchingBracket`;
   多光标逐个高亮;有选区不高亮;输入法组字期间只映射位置不重算。**只有配上的括号画底色**(高对比度下画边框):
   `cm-nonmatchingBracket` 透明、无边框(VSCode `_updateBrackets` 配不上不加装饰;Markdown 代码块 Crepe 原版的 baseTheme 红底也盖掉;
   第 213 轮 B 组 3,`code-editor-theme.spec.tsx`)。
2. **光标处取哪对按 VSCode `matchBracket`**(`bracketPairsImpl.ts`,第 302 轮 B 组):
   - 贴着的括号在字符串 / 注释 / 正则 / 模板字符串正文等非代码区间里不高亮(`// f(|x)`、`"a(|b)"`;VSCode 括号对 AST 不收这些括号;
     与转到括号、括号着色、智能选择同一口径 `codemirror-non-code.ts`,模板插值 `${ }` 里算代码照常高亮)。CodeMirror 会在同类记号内配对。
   - 光标两侧都贴着括号时取右边那个(VSCode 按贴着的括号起点取最大):`f(g(x)|)` 高亮外层 `f(…)`,`a(x)|(y)` 高亮 `(y)`;只取配上的,
     右边配不上(`(x)|(`)取左边配上的,两边都配不上才退回配不上的。CodeMirror 先看左边。
3. **大文件远端括号不卡**:CodeMirror 的语法树配对向左逐个 `prevSibling`,`@lezer/common` 在节点缓冲区内每次都从父节点开头重扫 →
   长列表平方级(2MB 扁平 JSON 数组光标贴末尾 `]`:一次约 0.6s,每次选区变化 / 输入都重算)。改为从父节点开头往右走一遍记下有括号
   角色的子节点再配对(线性);语法树未变时在同一父节点的括号间移动沿用上次结果。2MB 扁平 JSON 光标移到末尾 `]` 后一次选区派发
   < 50ms(CPU 时间),仍高亮首尾括号。

刻意差异:VSCode 括号对 AST 查询(另有旧式路径 20ms 时间上限,超时不高亮);这里不设上限,远端括号照常高亮。Markdown 编辑模式代码块
(Crepe 自带 basicSetup)仍用 CodeMirror 原版(代码块通常不大)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/codemirror-bracket-matching.ts` | `matchBrackets`(同 CodeMirror 签名,默认配置)、`bracketMatchingHighlight` 视图插件 |
| `src/panels/Editor/codemirror-basic-setup.ts` | 把 basicSetup 里的 `bracketMatching()` 换成上面的插件(样式由 `code-editor-theme.ts` 给) |

## 规范

- `bracket-matching.spec.ts`:JSON / JS / JSX / HTML / CSS / Markdown / 不完整代码 / 旧式模式 / 纯文本每个位置两个方向与
  `@codemirror/language` 的 `matchBrackets` 结果逐一相同;编辑后按新语法树重新配对;编辑器里的标记与类名;非代码区间里的括号不高亮、
  逐字符非代码判断与 `nonCodeRanges` 口径相同;两侧都贴着取右边;2MB 扁平 JSON 选区派发 CPU 时间。
