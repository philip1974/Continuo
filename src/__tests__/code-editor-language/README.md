# code-editor-language

行为契约:**代码编辑器按文件名给出语法高亮 —— TypeScript 的泛型箭头函数不打断高亮;VSCode 内置能高亮的常见语言
(Python / Go / Rust / YAML / TOML / Shell / Dockerfile / SCSS / SQL / XML / Java / C / Vue …)在 Continuo 也有高亮。**

## 行为

- 语言按文件名选,对齐 VSCode 的语言模式:
  - `.ts` / `.mts` / `.cts` → TypeScript(不开 JSX:`const id = <T>(x: T): T => x;` 是泛型箭头函数,不是 JSX 标签,
    后续代码照常高亮);`.tsx` → TypeScript + JSX;`.js` / `.jsx` → JavaScript + JSX;`.mjs` / `.cjs` → JavaScript。
  - `.json` / `.jsonc` / `.json5` → JSON(lang-json 语法不含注释:`//`、`/* */` 不着色,其余照常高亮);`.css`、`.html` / `.htm`;
    `.md` / `.markdown` / `.mdx` 与 Markdown Source 模式 → Markdown + 文首 YAML frontmatter。以上同步给出。文首 `---` 后面没有闭栏 `---` 时
    不是 frontmatter,整段按 Markdown(分隔线;CommonMark / VSCode markdown-it-front-matter 同要求闭栏,与大纲同口径):此前
    @codemirror/lang-yaml 的文法把其后整篇当 YAML,标题不能折叠、没有 Markdown 高亮,⌘/ 插入 YAML 注释 `# ` 把正文改成标题。
  - JSON 家族(对齐 VSCode `extensions/json`):`.webmanifest` / `.har` / `.geojson` / `.ipynb` / `.bowerrc` / `.jscsrc` / `.jslintrc` /
    `.vuerc`,及 JSON with Comments 的 `.eslintrc` / `.babelrc` / `.jshintrc` / `.jsfmtrc` / `.swcrc` / `.hintrc` → JSON(同步);
    `composer.lock` / `.watchmanconfig` → JSON(按文件名)。`.jsonl` / `.ndjson`(JSON Lines,每行一个值)→ 用 JSON 语法着色、逐行解析
    出各个对象(多个顶层值经错误恢复,不整篇报错;编辑器无 JSON 校验),语言名 `jsonl`:不提供 JSON 格式化(VSCode 的 JSON 语言功能
    同样不含 jsonl)。
  - 日志(VSCode 内置 Log 语言,`extensions/log`):`.log` 与 `*.log.?`(轮转出的 `app.log.1`;只认一个字符的后缀,同 VSCode)→ Log,
    按需加载。规则移植自 `log.tmLanguage.json`(同位置按规则顺序、取最早开始的匹配):日期 / 时间、级别关键字
    (TRACE·verbose / DEBUG / INFO·NOTICE / WARN / ERROR·FATAL·FAIL,含 `[warn]` 形式、`error:` 形式与时间戳后的单字母级别)、
    GUID / 哈希 / 数字 / 布尔 / `0x…` / URL / 带点的名字(常量)、引号字符串、`…Exception` 类型名、`at …` 栈帧行。颜色走语义 token
    (`--md-syntax-*`,亮 / 暗 / 两套高对比度):错误红色粗体、警告黄、信息绿、调试蓝、日期 / verbose 注释色(渲染出的 ERROR / FATAL 用日志错误色,不落到通用
    invalid 色)。语言名 `log`
    (格式化等命令显示该名)。
  - Diff / Patch(VSCode 内置 diff 语言,`extensions/diff`):`.diff` / `.patch` / `.rej` → diff,按需加载。规则移植自
    `diff.tmLanguage.json`(不用语言表里只看行首字符的旧式 diff 模式 —— 它把 `--- a/x` / `+++ b/x` 着成删除 / 新增色):
    文件头 `diff --git …` / `diff -u …` / `--- a/x` / `+++ b/x` / `*** a/x` 用文件头色(`--md-syntax-diff-header`,VSCode
    `meta.diff.header` 蓝色系,四套主题各有值);`+` / `>` 行新增色、`-` / `<` 行删除色、`!` 行改动(同文件头色)、`#` 行注释色。
    `@@ … @@` 区间、`index …`、`---` 分隔线、`Only in …` 与邮件头(`From:` / `Subject:`)不着色 —— VSCode 默认主题对这些 scope
    同样不配色。语言名 `diff`。超长行分词时间随行长线性(规则改写成不回溯的等价形式:行尾不是 ` ====` 时不试唯一不锚定行首的
    Perforce 文件头后半段规则,`@@` 区间不再在长串空白上回溯);达到 20000 字符的行不分词、整行不着色(VSCode
    `editor.maxTokenizationLineLength` 默认 20000)。
  - 其余按 `@codemirror/language-data` 的语言表(与 Markdown 编辑模式代码块同源)按扩展名 / 文件名匹配;该表认不出 / 认错的常见文件
    按 VSCode 内置的文件名 / 扩展名表先认(`Dockerfile.*` / `*.dockerfile` / `Containerfile` → Dockerfile;`.env` / `.env.*` → Properties;
    `.bashrc` / `.zshrc` / `.profile` / `*.zsh` 等 → Shell;`Makefile` / `GNUmakefile` / `*.mk` → Shell(语言表无 Makefile 语法,
    recipe 行本就是 shell,取最接近的);Python / Ruby / INI / properties / XML / ignore / bat 各族见 `src/__tests__/editor-language-config/`)。
    扩展名大小写不敏感(`.PY` 同 `.py`)。都认不出 → 按首行(shebang 等,见 `editor-language-config`),再认不出 → 纯文本。
- **超长行**(`long-line-language.spec.tsx`):文档含长度 ≥ 20000 字符(UTF-16 单元,不含换行符)的行时整篇不挂语法解析
  (VSCode `editor.maxTokenizationLineLength` 默认 20000)—— 不着色,但**只去掉解析、语言身份照留**(第 184 轮,此前整篇换成空语言):
  格式化文档(JSON;右键「格式化文档」照有)、复制元数据的语言名、同形字加框 / LRM / RLM 占位(代码文件照标,纯文本 / Markdown
  不标)、Markdown 源码标记都按该文件的语言;语言包自带的语言数据(注释符 —— ⌘/ 在 JS / TS / CSS / HTML / Go … 照常、括号、单词字符)
  与 VSCode 语言配置照留。懒加载语言照样加载语言包,只取语言身份与语言数据、不挂解析器(`languageWithoutParser`)。
  编辑中出现超长行(粘贴 / 合并行)即去掉解析,超长行全部消失(删除 / 拆行)即恢复该文件的语言解析;改名换语言
  时同样按有无超长行。语言名一类判断读 `languageIdentity`(挂着的语言,或超长行模式下保留的语言),依赖语法树 / 解析器的判断
  (缩进折叠还是语法折叠、全部折叠前强制解析、括号着色、JSX 自动闭合、回车括号缩进——超长行模式下不用,见 editor-language-config)仍看 `language` facet。超长行位置随编辑增量维护(只看改动触及的行与已知长行),不每键扫全文。动机:6 MB 单行 minified JS 每键
  dispatch 中位数 44.6ms(同内容 .txt 2.4ms),600 KB 单行 4.9ms(.txt 0.9ms);修复后 2.6ms / 0.8ms(e2e 页内测量,30 键中位数)。
  刻意差异:VSCode 逐行判定(只跳过那一行,别的行照常着色);CodeMirror 的 Lezer 解析不按行,只能整篇不解析 —— 含超长行的文档里
  短行也不着色,括号着色、语法折叠等依赖语法树的功能同样不可用。Markdown 源码模式不受此限(其链接 / 路径补全等
  依赖 Markdown 语法树);冲突比较视图不受此限。diff 语言自己的逐行限制保留(单独分词时用)。
- 语言表里的语言包按需懒加载(独立 chunk,首屏不变大):加载完成前先按纯文本显示,完成后原地换上高亮,不重建编辑器、
  不动光标 / 撤销历史;同一语言加载过一次后再打开即同步高亮。
- 防竞态:加载期间文件改名 / 换文件 / 编辑器卸载 → 旧文件的加载结果不套用到新文件(不报错)。语言包加载失败 → 保持纯文本。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/CodeEditor.tsx` | `pickLanguage`(同步可得的语言)、`languageDescriptionFor`(语言表匹配 + 补充文件名)、懒加载后 reconfigure 语言 Compartment |
| `src/panels/Editor/codemirror-long-line.ts` | 超长行上限、超长行位置(StateField,增量维护)与有无变化回调;CodeEditor 据此切换语言 Compartment |
| `src/panels/Editor/codemirror-log-language.ts` | Log 语言(StreamLanguage;移植 VSCode log.tmLanguage.json) |
| `src/panels/Editor/codemirror-log-tags.ts` / `code-editor-theme.ts` | 日志 tag 与语义配色 |
| `src/panels/Editor/codemirror-diff-language.ts` / `codemirror-diff-tags.ts` | Diff 语言(StreamLanguage;移植 VSCode diff.tmLanguage.json)与文件头 tag |

## Specs

| File | 覆盖 |
|---|---|
| `code-editor-language.spec.tsx` | .ts 泛型箭头函数无解析错误且后续 token 正常;各扩展名对应的 TS / JSX 配置;常见语言 / 补充文件名匹配;懒加载后高亮生效;加载中改名 / 卸载不串台 |
| `long-line-language.spec.tsx` | 超长行判定(上限 20000、各种换行、增量更新:新长出 / 删掉 / 合并成长行 / 多处长行);打开时含超长行 → 无解析、19999 照常;懒加载语言(Go)含超长行加载语言包只取语言身份 / 注释符、删掉长行后挂上解析;编辑中出现 / 消失切换;含超长行时改名仍无解析、语言身份随新名;含超长行时 JSON 右键可格式化且格式化可用、复制元数据带语言名,JS / TS / CSS / HTML ⌘/ 按各自注释符,JS 同形字加框 / RLM 占位而纯文本 / Markdown 不标;正常文件语言身份不变 |
| `log-and-json-lines.spec.tsx` | Log 的文件匹配(`.log` / `*.log.?`)、各规则着色、加载后语言名与四套主题配色、四套主题下渲染出的 span 带对应日志高亮类;JSON 家族扩展名 / 文件名;jsonl 逐行解析且语言名 jsonl |
| `diff-language.spec.tsx` | `.diff` / `.patch` / `.rej` 加载本仓 diff 语言;各规则 scope(文件头 / 新增 / 删除 / 改动 / 注释 / 不着色的区间·index·分隔线·邮件头);四套主题下渲染出的文件头 span 带文件头类、不带删除 / 新增类;病态长行(≤ 20000 字符)分词 < 100ms、超过 20000 字符整行无 scope、改写后的规则与原规则随机短行对照逐项相同 |
- 按路径认语言的优先级同 VSCode getAssociationByPath:完整文件名 > 文件名模式 > 扩展名(含同步内置语言的扩展名):`Dockerfile.json` 是
  Dockerfile、`.env.json` 是 dotenv。`.txt` 是纯文本(VSCode plaintext 登记 `.txt`),不按首行认(此前 `#!/bin/bash` 开头的 notes.txt
  成 Shell,⌘/ 把 shebang 改成 `!/bin/bash`);`CMakeLists.txt` 仍是 CMake。`.m` 是 Objective-C(VSCode objective-c 登记;语言表按顺序
  取到 Mathematica)。
- 认语言用的第一行是打开时内容的(改名时取当时的),之后编辑不再改语言(VSCode 模型的语言在创建时定下):超长行出现 / 消失、语言包加载完
  都按它。此前按此刻文档的第一行重认，删掉 shebang 后再出现超长行，语言丢了回不来。
- 认语言用的第一行按 tab 记(视图状态缓存,不分组):切 tab 重挂载 / 另一组的视图沿用 tab 首次挂载时认的语言,tab 关掉即丢。此前
  删掉 shebang 后切走再切回，按此刻首行重认成纯文本。改名 / 另存为不沿用(按新文件名与此刻首行重认,VSCode 按新资源新建模型)。但新名字(非 `.txt`)认成纯文本、改名前不是时沿用改名前的语言(VSCode textFileEditorModelManager 的 move):删掉 shebang 的 `run` 改名为 `run2` 仍是 Shell、`b.py` 改名为 `b` 仍是 Python。

- `.log` 的点分名字规则(第 151 轮):前置否定补上 `-`(此前一行近 2 万个连字符时每个位置都是合法起点、各自扫到行尾再回溯,一行约 0.8 秒,打开即卡)。

- `.log` 点分名字规则(第 151–152 轮):前置否定保持 VSCode 原文 `(?<![\w/\\])`(`path/to-file.txt` 的 `file.txt`、`1.2.3-rc.1` 的 `rc.1` 照常着色;第 151 轮为防回溯往里加过 `-`,改变了着色,已撤);回溯改由「每节至多 128 字符」压住(一行近 2 万个连字符不再平方),超过 128 字符的节不着色。

- 深嵌套文档(第 154 轮):嵌套 ≥ 约 2500 层的 JSON / TS 建语法树时上游 @lezer/common 递归,栈余量不足即 `RangeError`(V8 默认栈下余量不到一成,偶发);解析对象此后已损坏,留在解析上下文里会让之后每次编辑都抛错、输入全部丢失。内层解析抛错时本次以空树收尾(这篇不高亮 / 不折叠),编辑照常。测试用「先占掉四成栈」稳定触发;真实 Electron 渲染进程里的触发概率未验证。

- 嵌套极深的 JSON(第 164 轮):格式化输出长度 ≈ 缩进宽 × 层数²,1.7 万层(34KB)就超过字符串长度上限而抛 `RangeError`;嵌套超过 1000 层的不格式化,提示「嵌套太深,文档未改动」。
  - 第 165 轮:层数不超限但深处元素多时输出照样巨大(999 层里 14 万个元素,282KB → 抛 `RangeError`;999 层 × 每层 100 个元素 → 204MB):格式化结果超过 64Mi 字符的同样不格式化,提示同上(文案改为「嵌套太深或格式化结果过大」)。

- Markdown 源码模式的超大叶子块(第 168 轮):「连续非空行」总长达到 300 万字符的文档(超大的 GFM 表格、不含空行的长文本)整篇不挂解析 —— 上游 @lezer/markdown 把一个叶子块的所有行放在一次推进里收完,解析时间片打不断,光标在块里靠后时每敲一个字符都把「块首 → 可视范围」同步重解析(2.8MB 表格每键约 0.45 秒、8.5MB 约 1.25 秒、28MB 约 4.2 秒)。不挂解析时同超长行保护:不着色,依赖语法树的功能(链接点击 / 折叠 / 续写标记的上下文判断等)不可用,语言身份仍是 Markdown。
  - 只在打开 / 换语言时判一次,不随编辑维护(编辑中把块长过上限的,重开后才生效)。
  - 已知取舍:只看连续非空行,整篇是一个超过 300 万字符的围栏代码块的文档(本身不慢)同样不着色;低于上限的大表格仍按块长线性变慢(约 3MB 时每键约 0.45 秒)。
  - 第 169 轮:判定把 `\r\n` 当一个行尾(第一版把 `\r` 与 `\n` 各算一次,CRLF 文档里每行之后都像有个空行,永远判不出超大块)。大纲 / 索引 / 片段跳转的解析把关(`markdownParseWorkExceeds`)同口径:超大叶子块的文档大纲为空(8.5MB 表格的大纲每次防抖重解析约 1 秒,增量解析对整块没有收益)。
  - 第 170 轮:
    - 重载(外部修改 / 还原 / 另存为覆盖)按新内容重判一次(之前只在打开 / 换语言时判:小文档被外部写成 8.5MB 表格后仍挂着解析、每键 1.3 秒;反过来变小后一直不着色)。普通编辑仍不重判。
    - 围栏代码块里的行与 ATX 标题行不计入「连续非空行」:围栏代码逐行解析很快(整篇 20MB 约 30ms、每键约 45ms),标题会结束它之前的块 —— 带超大围栏代码块的笔记照常着色、有大纲(取代上面「超大围栏代码块同样不着色」)。紧凑列表 / HTML 块仍按连续非空行计(实测解析也快,属多拦;未细化)。
    - 缩进代码块(每行 4 个空格 / 制表符起头)连续 2.5 万行(中间隔空行也算)→ 源码模式同样不挂解析:它的每一行都是同一个节点的直接子节点,@lezer/common 混合解析对每个子节点在旧树里从头线性找(随行数平方),5.5 万行(2.9MB,低于字符上限)每键约 2.1 秒。只影响编辑器,不影响大纲(整篇解析只要十几毫秒)。
  - 第 171 轮:围栏开闭按 CommonMark 记(第一版只看「行首 3 个同字符」:行首的行内代码 `` ```code``` ``、围栏里带信息串的 `` ```js `` 行、比开头短的围栏行都被当成开 / 闭,奇偶翻转后其后的 8.5MB 表格被当成围栏内容漏拦,每键 1.2–1.3 秒)。开头 ≥ 3 个同字符且反引号围栏的信息串不含反引号;收尾 = 同字符、不短于开头、其后只有空白。
    - 已知多拦(取舍):列表项里每行 4 格以上的续行 / 子项连续 2.5 万行也按缩进代码计,整篇不着色(挂解析时每键 40–210ms,本不慢;只有机器生成的超长嵌套列表会碰到)。
  - 第 172 轮:围栏豁免只持续到围栏内第一个空行。判定不看容器 / HTML 块上下文:列表项标记行上开的围栏(`- ```sh`)的缩进收尾行、HTML 注释 / 块里的围栏行会被当成顶层开围栏,其后的 8.5MB 表格被当成围栏内容漏拦(每键 1.1–1.2 秒)。它们与表格之间隔着空行,过了空行就照常累计。取舍:围栏里有空行、且空行之后还有 300 万字符无空行内容的代码块会多拦(不着色、大纲为空);误开的围栏后面不隔空行紧跟超大表格的仍漏(未见实例)。
