# markdown-mark-input-rules

行为契约:**Markdown 编辑模式(Milkdown)里键入的 `*` `_` `~` `` ` `` 只在按 CommonMark / GFM 定界规则确实构成斜体 / 加粗 /
删除线 / 行内代码时才转换成格式;不构成的照常作为文字输入,保存后文件就是打出的文字。**

## 背景(第 280 轮审计 B 组)

Crepe 默认的行内标记输入规则(`@milkdown/preset-commonmark@7.23.1` emphasisStar / emphasisUnderscore / strong / inlineCode、
`@milkdown/preset-gfm@7.23.1` strikethrough)只用正则匹配,不看定界规则:段尾打 ` cp ~/a ~/b; match *.ts and *.js; 2 * 3 = 6 and 4 * 5`
→ ⌘S 写成 `cp ~~/a~~ /b; match *.ts and* .js; 2  *3 = 6 and 4*  5`;`takes ~5 min to ~10 min` → `~~5 min to~~ 10 min`;
`a ** b ** c` → `a  **b**  c`;`**foo__` → 加粗 foo;`` ``a` `` → 行内代码 a。打进去的 `~` `*` 被吞、文字被错误加格式,保存后不可恢复。

参照:CommonMark 6.2(左 / 右侧定界:开定界后不是空白、收定界前不是空白;`_` 不能在词内开合)、6.1(反引号串等长)、
GFM 删除线(1 或 2 个 `~`、首尾相同、左右定界)。

## 行为

- 候选仍由上游正则找(触发时机、转换方式、行内代码里不转换不变);找到后把光标前的文字(最多 500 字,含刚打的字)交给与
  Milkdown 解析器同一套语法(micromark + GFM + 公式)的行内分词器,**只有恰好在这段范围解析出该标记才转换**,否则字符照常输入。
- 强调 / 删除线另按 CommonMark 原文的左右侧定界规则再判一次开 / 收定界符:micromark 让后面紧跟 `*` `_` `~` 的定界符也能开
  (`b*~*`、`中*_a*`),但这些留作文字的字符写出时转义(`\~` `\_`),读回开不了 → 不转换。
- 候选范围里已有同种标记不转换(ProseMirror 里同种标记会并成一个,里层定界符丢失:`*x *b* c*` 写成 `*x b c*`)。
- 开定界符与刚打的收定界符所带标记不同(这对定界符跨过已有标记的边界,如 `*x~y* z~` 的 `~`)不转换:原文里已有标记的定界符
  先配对,这对开不成;光标前已转换的文字没有那些定界符,解析器看不出。
- 行内代码的范围里已有任何标记(`` `~a~` ``)不转换:原文里那是代码的字面内容,标记的定界符已不在。
- 照常转换:`*a*`、`_a_`、`**a**`、`__a__`、`~~a~~`、`~a~`、`` `a` ``、段首 `*a*`、中文 `中*文*字`、前文有不成对的 `*`
  (`2 * 3 and *b*` → 只 `b` 斜体)、`***a***`(斜体 + 加粗)。
- 不转换:上面背景里的各例、`__foo**`、`~~~a~~~`、`b*~*`、`中*_a*`、`*x *b* c*` 的外层。
- 转换后紧接着退格 → 撤销输入规则,回到打出的文字(同上游)。

## Specs

| File | 覆盖 |
|---|---|
| `mark-input-rules.spec.tsx` | 真实 Crepe(jsdom,同 editor-milkdown-structure-writeback 的夹具):段尾逐字输入不构成标记的各例 → 无标记、序列化即打出的文字、读回无标记;构成标记的各例 → 恰好一个对应标记、序列化写回定界符;段首 / 中文词内斜体;`***a***` 与同种标记不嵌套;定界符跨过已有标记边界、行内代码盖住已有标记不转换;模糊测试(随机键入定界符 / 字母 / 汉字 / 空格 / 标点,转换后补一个空格)序列化读回的文字与标记与编辑器一致(`FUZZ_SEED` / `FUZZ_N`);加粗后紧接退格撤销输入规则 |
| `tests/e2e/markdown-mark-input-rules.spec.ts` | 真实 Electron:编辑模式段尾打复现句(`~` / `*` / `**` 混用)→ 没有任何标记、⌘S 后文件即打出的文字;再打 `**ok**` → 只有 ok 加粗、⌘S 后文件以 ` **ok**` 结尾 |

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/milkdown-mark-input-rules.ts` | `installMarkInputRules`:摘除上游五条行内标记输入规则,换成同正则 + 解析器确认(`endsWithInlineConstruct`)+ 原文定界规则(`delimitersFlank`)+ 范围内无同种标记 + 开收定界符所带标记相同(行内代码:范围内无标记)的版本,转换仍由上游 `markRule` 做 |
| `src/panels/Editor/MilkdownEditor.tsx` | 创建 Crepe 时安装 |
