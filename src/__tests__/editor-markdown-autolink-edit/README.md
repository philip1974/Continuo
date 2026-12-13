# editor-markdown-autolink-edit

行为契约:**Markdown 编辑模式里编辑自动链接的文字,地址跟随文字;保存结果绝不出现文字与地址分家的链接**。

## 背景(第五十轮审计 A2)

段落 `Para with https://example.com bare.`,编辑模式光标放在 URL 末尾输入 `/p`,保存 → `Para with [https://example.com/p](https://example.com) bare.`,
点击跳原地址。链接 mark 是 inclusive 的(接着链接打字并进链接),但只改了文字、地址仍是旧的;序列化只在文字 = 地址时写裸形式,
于是写成文字与地址不一致的 `[文字](地址)`。

参照:Typora / Obsidian 实时预览 —— 裸链接的地址就是它的文字,改文字即改链接;GFM 自动链接规则(micromark-extension-gfm-autolink-literal)。

## 行为

只针对**编辑前文字 = 地址**的链接(原文是裸链接 `https://…` / `www.…`(地址 `http://www.…`)/ 邮箱(地址 `mailto:…`),或 `<url>` 自动链接),
且只看这次编辑碰到的(改了它的文字,或紧挨着它前面改动):

- 编辑后文字仍是合法链接 → 地址 = 新文字(www. 补 `http://`,邮箱补 `mailto:`);保存成裸链接(原文是 `<url>` 的保持 `<url>`)。
  URL 末尾 / 中间插字、删字都一样。
- 裸链接形状(http(s):// / www. / 邮箱)按 GFM 自动链接文字重新认定 —— **直接用解析器**(Milkdown 的 remark + GFM,即保存后重新打开的
  同一认定;编辑跟随与序列化的裸写判定共用 `gfmLiteralLinks`),判定范围是链接所在的「词」(到空白为止,含链接前后紧挨着的文字):
  - 遇空白截止(末尾打空格再打字:只有空格前的一段是链接);GFM 不算进链接的结尾(句末标点 `?!.,:*_~'";`、不配对的 `)`、像实体的 `&x;`)
    不带链接(末尾打 `.` → 句号是普通文字),**文字仍在,接着打字链接随之延长**:`https://example.com` 后逐键打 `.cn` → `https://example.com.cn`;
    `…/p` 后 `?q=1` → `…/p?q=1`;邮箱 `.cn` 同理。保存仍是裸链接(第五十一轮审计 A4:此前停在标点前,保存成 `<https://example.com>.cn`)
  - GFM 算进链接的照算:`https://example.com` 后打全角「。」「，」→ GFM(micromark)把它们算进链接(路径部分),编辑器里同样算进;保存
    原样 `https://example.com。`,不转义成 `https\://example.com。`(第五十一轮审计 A2:此前跟随按自写正则去掉了链接,序列化器却按 GFM
    认为会被识别成链接而转义,两边判定不一致)
  - 开头不再合法(删掉协议、段首在链接前打字并进了链接)→ 去掉链接,剩普通文字
  - 链接前紧挨着打了字母 / 删掉了前面的空格,使前一个字符不再满足 GFM 要求(`xhttps://…`)→ 去掉链接(保存成 `xhttps://…` 普通文字,
    不写出 `x<https://…>`)。邮箱按 GFM 连前面的字母一起认(`a@…` 前打 `n` → `na@…`)
  - 「前一个字符」按 Markdown 里实际紧挨着的字符:词从一段带加粗 / 斜体 / 删除线 / 行内代码的文字之后(或这些标记的开头)起时,
    紧挨着的是写出的定界符 `*` / `_` / `~` / `` ` ``,不是前一个可见字符(第九十五轮审计 B 组 6:`x **bo** https://a.b y` 删掉
    链接前的空格,此前按 `o` 判定去掉了链接,而 `**bo**https://a.b` 里 GFM 仍认链接 → 写不出)
  - 原文只有尖括号才成立的(`x<https://…>`、`<https://…>abc`)只看链接本身的文字,不把前后的字并进链接
- 其它协议的 `<url>`(如 `<ftp://…>`)按 CommonMark 自动链接:取到空白为止,仍是 `协议:…` 形状 → 地址 = 文字,否则去掉链接。
- 文字 ≠ 地址的链接(`[docs](https://example.com)`、`[https://a.com](https://b.com)`)改文字 → 地址不动。
  是不是自动链接按**这段链接自己**编辑前的文字判定(编辑前的位置映射到编辑后;与之重叠的编辑前链接段都是自动链接才算):同地址的
  `[文字](地址)` 与裸链接的链接 mark 完全相同,不能按 mark 相等认(第 136 轮审计 A1:`see [tt](https://e.com/p) and https://e.com/p`
  在 tt 中间打字,此前借用了裸链接的认定、链接被去掉,保存成 `see tXt and …` 且不报告写不出)。
- 只改块属性 / 包裹的结构性步骤(`structure` 的 ReplaceAroundStep:setNodeMarkup 改标题级别 / 段落改标题、wrap 进引用、lift)不改文字,
  不算编辑:不重新认定链接、不补回去掉的链接。**打开文档不改文档**:打开时 Crepe 的标题 id 同步(syncHeadingIdPlugin)对标题
  setNodeMarkup,此前跟随把它当编辑、波及下一段同地址的裸链接,打开 `## [t](https://e.com/p)` + 下一段 `https://e.com/p` 即去掉标题链接
  (第 136 轮审计 A1,结构编辑模糊测试 `FUZZ_SEED=1361` round 45 找到)。
  例外:**代码块换成段落 / 标题**(⌘⌥0 等 setBlockType,同为结构性步骤)—— 原本不可链接的文字成了可链接的,整块算编辑,按 GFM
  补链接,保存成裸链接(第 137 轮审计 A2-2:此前保存成 `see https\://e.com/p and www\.x.org`)。段落改标题、标题 id 同步(内容类型不变)
  仍不补。
- 判定近线性:一段里很多 `[文字](地址)` 时,段末打字每键的耗时不随链接数平方增长(编辑前的链接段按位置二分查找;第 137 轮审计
  A2-1:此前一段 600 个链接每键 ~60ms、1500 个 ~300ms)。
- 一次撤销:文字与地址一起回到原样。
- 输入法组字期间不改文档(组字中改 mark 会打断输入法);组字结束后补判(组字后的第一个非组字事务,或 compositionend 后 ProseMirror
  收尾完仍没有事务时补派一个空事务)。链接末尾 / 中间用输入法打「中文」→ 结束后地址跟随,保存 `https://example.com中文`
  (第五十一轮审计 A3:此前跳过所有组字事务、结束后不补判,保存成 `[https://example.com中文](https://example.com)`)。
- 普通文字随编辑成了链接形状 → 补链接(第五十二轮审计 A1:新打的 ` see https://example.com done` / `www.example.com` / `a@example.com`、
  `https//example.com` 中间补 `:`,此前没有链接 mark,保存时 GFM 序列化把它们转义成 `https\://…` / `www\.…` / `a\@…`)。
  范围是这次编辑碰到的「词」(不含链接、不在行内代码 / 代码块里),同样直接用解析器(`gfmLiteralLinks`)认定,地址与 GFM 一致;
  保存原样(裸写),重新打开 / GitHub 同为链接,与 VSCode 纯文本编辑一致。粘贴纯文本网址同样是链接;从源码模式切回编辑模式时内容
  重新解析,裸网址本就是链接。补链接与触发它的那次输入同一步撤销(⌘Z 一并撤掉);只去掉链接(只改 mark,不改文字)不补回。
  Markdown 里裸写的网址本就是链接(Milkdown 的 GFM 解析连原文转义的 `https\://…` 也认作链接),要纯文字网址用行内代码。
  去掉链接后保存照常(写成 `https\://…`;纯文字网址写不出,读回仍是同文的链接 —— 只差这一点不报告写不出、不写回原文;第九十六轮
  审计 B 组:此前整段写不出,改动不落盘)。
  `www.` 刚打出时 GFM 认作链接 `www`(地址 `http://www`,句点不计入),接着打字随之延长。
- 整块重写时与地址同文、remark 会写成 `<…>` 的链接,`<…>` 不是合法 CommonMark 自动链接(GFM 认的邮箱 `a@example.-om`,
  域名段以 `-` 开头)→ 写成 `[文字](mailto:…)`(此前写 `<a@example.-om>`,重新打开成了带尖括号的文字;模糊测试找到)。
- 就地改原文(只差打的那几个字,`milkdown-source-blocks`)与整块重写两条序列化路径结果都正确;整块重写时普通文字里的 `://` 按 remark
  转义(`xhttps\://…`),解析回来同样是文字。原文件没有自动链接时,新的同文链接裸写(见 `editor-milkdown-roundtrip-style/`)。

## Specs

| File | 覆盖 |
|---|---|
| `autolink-edit.spec.tsx` | 真实 Crepe(jsdom),就地改原文 / 整块重写各一遍:末尾 / 中间插字、删字、链接前打字(句中 / 段首)、末尾空格 / 句号、删协议、`<url>` / www. / 邮箱 / `<ftp://>`、`[文字](地址)` 不动(含同地址裸链接在同段 / 下一段、打开不改文档)、段落改标题 / 包进引用不补回去掉的链接、代码块换成段落 / 标题补链接、撤销;一段 150 / 300 个 `[文字](地址)` + 末尾裸链接段末打字,`Mark.eq` 调用次数近线性(翻倍 < 2.6 倍);加粗 / 斜体 `_` / 删除线与裸链接之间的空格删掉仍是链接、保存读回同一链接;全角标点、逐键续写 `.cn` / `?q=1`、输入法组字;新打的网址 / www. / 邮箱、补 `:`、新段落、撤销、粘贴、只去掉链接(保存照常、不报告写不出)、代码里不处理、`$`;`<…>` 不成立的同文链接;模糊测试(链接附近随机逐键插字 / 删字混合,含链接被打断后重新成形)后,编辑器里的链接 = 保存结果重新打开的链接,`FUZZ_N` / `FUZZ_FROM` / `FUZZ_SEED`) |
| `src/__tests__/editor-milkdown-roundtrip-verbatim/roundtrip-verbatim.spec.tsx` | 模糊测试(含裸链接)装上同一插件,编辑后输出解析回来与文档相同 |
| `tests/e2e/markdown-writing.spec.ts` | 真实 Electron:裸链接末尾打字保存后为裸链接、地址跟随 |
| `tests/e2e/markdown-autolink-follow.spec.ts` | 真实 Electron(真实键盘 / CDP 输入法):全角标点、续写 `.cn` / `?q=1`、输入法组字「中文」后保存 |

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/milkdown-autolink-follow.ts` | `followEditedAutolinks`:appendTransaction 里按编辑后的文字重新认定自动链接;`gfmLiteralLinks`:用解析器认定 GFM 自动链接文字;`createAutolinkFollower`:组字期间记下、结束后补判 |
| `src/panels/Editor/milkdown-writing-keys.ts` | 写作按键插件的 appendTransaction / compositionend 调用它(解析器取 remarkCtx) |
| `src/panels/Editor/milkdown-markdown-style.ts` | 裸写判定 `bareLinkText` 用同一 `gfmLiteralLinks` 确认连同后面紧跟的文字解析回同一链接 |
