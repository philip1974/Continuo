# text-stats(StatusBar 用统计)

行为契约:**字符串行数 / 词数 / 字符数**纯函数。
StatusBar 实时显示当前 active editor tab 的统计,源自这些函数。

## 模块

| 文件 | 职责 |
|---|---|
| `src/lib/text-stats.ts` | `computeTextStats(s)` → `{ lines, words, chars }` 单遍纯函数;`startTextScan(s)` 同一遍扫描可分段推进(另给出按多数的行尾),大文件状态栏在空闲时分片用(见 `statusbar-large-file-stats/`) |

## 关键行为

- `lines`:与编辑器 CodeMirror `doc.lines` 一致(按 `/\r\n?|\n/` 切行):`''` → 1(空文件编辑器显示第 1 行,VSCode 同);`'a'` → 1;`'a\nb'` → 2;尾部换行算空行(`'a\n'` → 2);`\r\n` 计 1 个换行,孤立 `\r` 也计换行
- `words`:`''` → 0;`'  '` → 0;按 `\s+` 切分,另按 CJK 口径(同 Word / Typora / Obsidian 的中日文字数):
  - CJK 表意字(基本区、扩展 A–I、兼容表意字;扩展 B 起为代理对,按完整码点算 1 字)与平假名 / 片假名(含半角片假名)每字计 1 词,并结束当前词:`'今天天气很好'` → 6;`'用React写组件'` → 5
  - 全角 / CJK 标点(`，。！？「」《》、` 等)与空白一样分词、本身不计:`'你好，世界！'` → 4;`'React，Vue'` → 2
  - 通用标点(`“” ‘’ — …`)不单独成词,夹在词里照常连着:`'他说“你好”……'` → 4;`'don’t'` → 1
  - 韩文谚文仍按空格切词;emoji 仍按非空白段计;全角字母 / 数字是普通词字符
  - 不含上述字符的文本与旧 `trim().split(/\s+/)` 口径逐字节等价(U+2010 以下走只判空白的快路径,大文件不退化)
- `chars`:与编辑器 CodeMirror `doc.length` 一致:`''` → 0;每个换行计 1 个字符 —— `\r\n` 计 1(crlf 文件不多算 `\r`),孤立 `\r` / `\n` 各计 1;其余按 UTF-16 code units(`'🌍'` = 2,不严格等价 Unicode 字符)
