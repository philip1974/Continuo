# editor-crlf-line-endings

行为契约:**CodeEditor(代码文件 / Markdown Source 模式)保留 CRLF 文件的换行风格**。

此前 CodeMirror 默认按 `/\r\n?|\n/` 切行,`doc.toString()` 固定用 `\n` 拼接 → CRLF 文件一次按键后
回传 store 的全文全变 LF,与读盘原文 `originalContent`(`\r\n`)永不相等:撤销回原样仍 dirty、
关窗弹未保存、保存 / 自动保存把整文件改成 LF。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/editor-encoding.ts` | `lineEndingStyle` / `detectLineEnding`(CodeEditor 再导出;状态栏行尾项同口径):照 VSCode `PieceTreeTextBufferBuilder._getEOL`,CR 类换行(CRLF + 孤立 CR)超过全部换行一半 → CRLF,否则 LF;`mixed` = 按该行尾拼接还原不了原文 |
| `src/panels/Editor/CodeEditor.tsx` | emit 全文用 `doc.sliceString(0, len, eol)` 按文件风格拼接;混合换行原文:文档回到加载时的各行且行尾未改 → emit 原文本身;外部重读按新内容重定风格 |
| `src/panels/Editor/codemirror-line-ending.ts` | `mixedLineEndingSource` 状态字段:混合换行原文(行内容 / 原文 / 多数行尾)存在 EditorState 里 |
| `src/panels/Editor/editor-view-state-cache.ts` | `stateDocIs`:缓存状态是否就是 value 的各行(混合换行按行比,单一行尾按拼接比);`reloadCachedCodeEditorStates`:后台重载清掉原文记录 |

## 关键行为

- 纯 CRLF 文件:编辑后回传全文仍是 CRLF;保存写盘即 CRLF。
- 改后撤销回原样 → 全文与原文逐字节相等 → 不 dirty。
- 回车、粘贴 / 拖放 LF 多行文本 → 正常分行,落盘统一为 CRLF。
- LF 文件:行为不变。
- 混合换行(CRLF 与 LF / 孤立 CR 并存):按多数统一(同 VSCode:CR 类换行超过一半 → CRLF,否则 LF,各半为 LF),编辑后整篇写成该
  行尾;状态栏行尾项显示它。改后撤销回原样(含更改行尾序列后撤销)→ 回传的全文就是读盘原文,不 dirty、不改写磁盘(VSCode 加载时统一、
  撤销回加载版本不算脏;第一百三十二轮 B 组)。行尾已被统一(更改行尾序列直接改了内容)之后,撤销不再回到混合原文。
- 混合换行原文记在编辑器状态里(`codemirror-line-ending` 的 `mixedLineEndingSource` 状态字段),随视图状态缓存跨切 tab / 重挂保留
  (VSCode model 不随编辑器切换销毁):改后切走再切回,撤销回原样仍是原文、不脏;撤销回原文后切走再切回,撤销 / 重做历史保留(缓存
  状态按行比对混合原文,`stateDocIs`);切走期间行尾被统一 → 切回后撤销不回到混合原文(第一百三十三轮;此前原文只记在挂载实例上,
  重挂后撤销回原样仍脏、⌘S 改写整篇,撤销回原文后切走再切回则历史整个丢掉)。关闭时留存的状态不带原文记录(只留文档 / 选区 / 折叠 /
  撤销历史),重开时磁盘内容是混合原文且就是文档各行才重新记下。
- 外部重载(挂着的视图与后台 tab 缓存的状态同口径)清掉原文记录:「撤销回原样交回原文」只适用于加载以来未被外部重载的情况 ——
  撤销重载回到的是统一行尾的旧行(VSCode `ModelService.updateModel` 重载是一步编辑)。此前后台 tab 的缓存状态留着原文记录,切回撤销
  重载写回旧的混合原文,与挂着时(统一行尾)不一致(第一百三十四轮)。
- 只含 CR 的文件(老 Mac 换行):VSCode 没有 CR 行尾、读入时统一成 CRLF;这里同样判为 CRLF,编辑后写成 CRLF,撤销回原样仍是原文、不脏。
- 刻意差异:VSCode 加载即在内存里统一行尾(未编辑直接保存也写统一后的内容);这里不编辑不改写,只在编辑后统一。Markdown 编辑模式
  (Milkdown)对混合 / 只含 CR 的文件仍按原样写回未改的块(见下)。
- 外部重读(reload)改变换行风格 → 跟随新内容;仅换行风格不同、行内容相同 → 不整篇替换文档。
- 外部重读的光标 clamp 按文档坐标(CRLF 在文档里占 1 位),不越界抛错。

## 设计取舍

不用 `EditorState.lineSeparator` facet:它不改变 `doc.toString()`,且配置后 `state.toText` 只按该分隔符切行,
粘贴 / 拖放的 LF 多行文本会整段挤进一行(本目录粘贴用例对此做了变异验证)。

## Markdown 编辑模式

Milkdown(Markdown 编辑模式)同样保留:CRLF 的 `.md` 在编辑模式编辑保存后仍是 CRLF;混合 / 只含 CR 的 `.md` 不改行尾(未改的块
原样,`milkdown-source-blocks` 的 `sourceEol`:全部换行是 CRLF 才写 CRLF),见 `editor-milkdown-roundtrip-verbatim/`。

e2e:`tests/e2e/mixed-line-endings-undo.spec.ts`(混合 / 只含 CR:撤销回原样不脏、⌘S 磁盘不变;编辑后保存按多数统一;后台 tab 被外部
重载后切回撤销重载按统一行尾)。
