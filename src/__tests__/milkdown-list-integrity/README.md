# milkdown-list-integrity

Markdown 编辑模式(Milkdown)里列表的结构编辑不改坏文件(第九十四轮审计 B 组,低频异常专项)。规范:`list-integrity.spec.tsx`
(真实 Crepe 跑打过构建期补丁的 @milkdown / micromark 产物,milkdown-patched project)。

## 行为

### 1. 有序列表序号同步不改不相干的块

- 无序列表的首项是有序项(粘贴 / 移动 / 删除 / 拖动之后)时整个列表转成有序列表(上游语义,立即可见),各项序号从 1 起、
  类型都是有序;**只改这个列表里的项**。上游 `@milkdown/preset-commonmark` 7.23.0 `syncListOrderPlugin` 把列表内的相对位置当文档
  绝对位置改属性:改到前面的标题(`## Title` 保存成 `# Title`)等块,列表在文首时抛 `No node at given position` /
  `NodeType.create can't construct text nodes`、按键无效。上游 7.23.1(Milkdown/milkdown#2524)已改为绝对位置(此前为回移的构建期补丁,
  升级后删除)。
- 无序列表里的非首项若是有序项(粘贴 `1. n1\n2. n2` 进 `- aaa` 的 `aa|a`:粘进来的项保留有序类型)→ 改回无序项(`•`)。
  保存时它本来就写成 `-` 项(序列化只看所在列表;CommonMark 里列表类型不同即两个列表,粘进同一列表的项就是这个列表的项),
  上游却显示成 `2.`,之后把它移到首项会把整个列表静默改成有序。刻意差异:上游 7.23.1 仍保留这种不一致。
- 有序列表里的无序项改成有序项(上游原有)。
- 无序列表因首项有序整个转成有序列表时保持原来的松紧:紧凑的 `- b1\n- b2` 拖入有序项 `o2` 到首项 → 保存成 `1. o2\n2. b1\n3. b2`
  (第九十五轮审计 A 组;上游 7.23.1 一律设成松散,项间多出空行。构建期补丁)。

### 2. 跨相邻子列表复制,粘到列表项里

- 选区从一个子列表(有序)跨到相邻子列表(无序)复制,粘到另一个列表项里:粘贴成功,复制的项都在,文档合法,无页面错误。
  此前切片里打开的列表项首子节点是列表(首段被切掉),prosemirror-transform 的 Fitter 抛 `Called contentMatchAt on a node with
  invalid content`,内容不变。现在默认粘贴因**这一种错误**失败时,切片开口边上内容不合 schema 的节点前补上必需的节点(列表项缺的
  首段;补出的段落随开口打开,空的打开节点被丢掉,不多出空段)再粘;合规切片照旧走默认粘贴,其他异常照常抛出
  (`src/panels/Editor/milkdown-paste.ts` 的 `repairOpenSlice` / `pasteRepairedSlice`)。
- 选区从列表延伸到表格表头格里(第一格或后面的格)复制,粘到别处:粘贴成功,粘进来的表格是表头(到选区止处)+ 一行同列数的空数据行
  (GFM 合法表格),文档合法(第九十五轮审计 A 组)。此前切片里的表格只有表头行,默认粘贴收尾补出的数据行没有格,改坏表格的事务
  被拦下 → 粘贴静默无反应。没有只含表头行的表格时切片原样(`completeHeaderOnlyTables`)。

### 3. 列表起始的解析偏差(micromark,按 CommonMark 修正)

- `    code\n\n3. item`:缩进代码块 + 起始号 3 的有序列表(cmark 同),不是段落;编辑该项后写出 `3. itemX`,不再写出 `3\.`。
  micromark 4.0.2(最新 4.0.3 同)`lib/initialize/document.js` 把仍开着的缩进代码块当成「被打断的段落」,套用「打断段落的有序列表须从 1 起、
  列表项不得以空行开头」(micromark/micromark#272)。照未合并的上游修复(micromark/micromark#228)构建期补丁:缩进代码块不算
  可打断的流内容。段落之后(`para\n3. item` 仍是段落)不变。补丁同时作用于源码模式安全判定用的 micromark(同一模块),判定与
  Milkdown 解析一致。

- 段落后一行新开的容器里以空项 / 起始号非 1 的列表开头(`- item\n  > -\n  > - inner`、`a\n- -`、`a\n> 2. b`):容器里是列表
  (commonmark.js / cmark-gfm 同),不是段落;编辑后照常保存(第九十六轮审计 B 组)。micromark 开了新容器后仍按「打断段落」判同一行
  后面的内容(micromark/micromark#252)。照未合并的上游修复(micromark/micromark#253)构建期补丁:新容器开了之后清掉打断标记。打断段落
  的首个容器本身仍受限(`a\n2. b`、`foo\n*` 仍是段落)。

### 4. 列表回车后很快按下的字

- 回车新建列表项后在下一帧之前按下的字落在光标处(`- xy`,不是 `- yx`)。上游 `@milkdown/components` list-item-block 挂载后下一帧
  无条件把选区还原成挂载时的位置:其间输入的字被留在光标后(低端机 / 长文档一帧可达 30ms+)。上游 7.23.1(Milkdown/milkdown#2522)
  已改为只还原到挂载时那份文档上,文档变了就不还原(此前为回移的构建期补丁,升级后删除)。

### 5. 补丁本身

- 锚点命中真实产物(含 micromark 的 `development` 条件 dev 产物);对不上直接报错(构建失败)。renderer 构建、dev 预打包与 vitest
  (milkdown-patched project,连同 remark-parse → mdast-util-from-markdown → micromark 一起 inline)都经过这些补丁。
