# milkdown-drag-drop

Markdown 编辑模式(Milkdown)里拖动内容的落点(第一〇六轮审计 B 组)。规范:`text-drag-drop.spec.tsx`(真实 Crepe,经 MilkdownEditor
挂载;jsdom 无布局,放下处由 `posAtCoords` 桩给出);真实拖放见 `tests/e2e/markdown-text-drag-drop.spec.ts`(合成 DragEvent)。

## 对照

- 文本编辑器拖动选中文字 = 移到放下处的光标位置(VSCode 编辑器 `editor.dragAndDrop`、CodeMirror 6 `dropCursor` 同),⌥ / Ctrl 拖动为复制。
  ProseMirror 的默认 drop(`prosemirror-view` `input.ts` `handleDrop`)用 `dropPoint` 在放下处找能放下该切片的位置,行内切片就插在放下处。
- Crepe 的块手柄拖动整块(`@milkdown/plugin-block`)由拖放指示线(`@milkdown/plugin-cursor` → `prosemirror-drop-indicator`)画块间横线,
  放下到线所在的块边界(Notion / ProseKit 的块拖动同)。

## 行为

### 1. 拖动选中文字

- 选中文字拖到别处文字里:移到放下处(原处删除),不跳到块与块之间。`First para with **bold** word.` 里的 `bold` 拖到
  `Second para here.` 的 `here` 后 → `Second para here**bold**.`;拖进紧凑列表项的文字 → 插进该项,不新开列表项、列表不变松散。
- 一次撤销还原拖放前的文档。
- 拖动经过编辑器时不显示块间指示线(落点不在块间,不画误导的线;落点由浏览器的拖放光标示意)。
- 从别的编辑器(另一个编辑器组的 Markdown 编辑视图)拖来的文字同样插在放下处。
- 落在被拖选区上不执行(第 345 轮 B 组;同代码编辑器 `src/__tests__/editor-mouse-multicursor/` 第 7 条,VSCode
  `DragAndDropController._onEditorMouseDrop`):放在选区内部不移动也不复制 —— 文档、选区、撤销栈都不变(此前 ⌥ 拖到 `bold`
  中间变 `boboldld`,不按 ⌥ 时先删再插多一步空撤销);按住复制修饰键(mac ⌥,其它 Ctrl)只允许放在选区首 / 尾边(复制到选区旁);
  选区外照常移动 / 复制。只管从本视图拖起的选中文字:块手柄 / 可拖动节点的拖动(`view.dragging.node`)、别的编辑器拖来的、文件拖放不受影响。
- 落点在代码块里同样如此(第 346 轮 A1):Crepe 代码块节点视图 `stopEvent()` 恒为 true,drop 交给代码块内嵌的 CodeMirror,
  不经 ProseMirror `handleDrop`;此前 CodeMirror 把本视图拖来的内容当外部拖入、插入 Markdown 源码且不删原处。现由代码块
  CodeMirror 上的 `codeBlockDragDropGuard` 接管本视图(`view.dragging` 存在且不带 node)拖来的 drop:落点(代码块内偏移 +
  内容起点)在被拖选区内按上条规则不执行(`Alpha para.` 段首 ⇧⌘↓ 选到文末拖到 `code` 中间 → 文档 / 代码块 / 撤销栈不变,⌥ 同);
  否则按 ProseMirror 默认 drop 的顺序执行 —— 不按 ⌥ 为移动(先删原选区)、⌥ / Ctrl 为复制,在映射后的落点插入切片的纯文字
  (代码块只收文本;块间按 ProseMirror 默认纯文本序列化 `textBetween(…, '\n\n')`,`**bold**` 插入 `bold`),选中插入内容,
  一次撤销还原。例外(第 347 轮 A1):选区起点在代码块前、终点在代码块里,移动时删除把代码块剩余部分并进起点段落、
  映射后的落点已不在代码块 —— 改按 ProseMirror 默认 drop 的 `replaceRange` 结构化插入切片(`Alpha |para.` ⇧ 单击到 `co|de`
  拖到 `d|e` → 段落 `Alpha dpara.` + 代码块 `coe`,不再把代码块拆成段落里的 `\n\n`);落点仍在代码块(选区起点在代码块里、
  两端都在代码块外、⌥ 复制不删除)照常插纯文字。代码块内部自身的拖动(从 CodeMirror 拖起,`view.dragging` 为空)仍按代码编辑器规则
  (`codemirror-drag-drop-guard`);外部 / 别的编辑器拖入代码块仍按纯文本插入(见 §2)。

### 2. 从编辑视图外拖来的纯文字(代码编辑器 / 其它应用)

- 只带 `text/plain`(没有 `text/html`、不是本视图里的拖动)的拖入与粘贴纯文本一样按 Markdown 解析(剪贴板插件无 HTML 时按
  Markdown 解析,见 `src/__tests__/editor-clipboard/` §4):代码编辑器里 `**bold** and # not` 拖到 `Target para.` 末尾 → 保存为
  `Target para.**bold** and # not`(此前按字面插入、保存成 `\*\*bold\*\*`)。落点 / 选区 / 撤销仍是 ProseMirror 默认 drop。
- 只带 `text/uri-list`(没有 `text/plain`)的拖入不按 Markdown 解析,照字面插入(与粘贴相同)。
- 解析结果是无格式的单段文字时继承落点格式(同粘贴 `replaceSelectionWith(node, true)`):`XYZ` 拖进 `**boldword**`、
  `[linktext](…)`、`` `codeword` `` 中间 → `**boldXYZword**`、`[linkXYZtext](…)`、`` `codeXYZword` ``,不把原格式切成两段;
  段尾无格式处照常无格式;自带格式的(`**x**`)不继承、照解析结果插入(拖进粗体中间仍是粗体);多块内容照解析结果插入。
- 落点在表格单元格里 → 与格内粘贴相同压成一行插在格内(多段之间一个空格):`p1\n\np2` 拖进 `| cellone | 2 |` 的 `cell` 后 →
  `| cellp1 p2one | 2 |`,表格结构不变(此前默认 drop 把多段拆成多个格)。压成一行后是无格式单段文字时同样继承落点格式:格内
  `**boldword**` / `[linktext](…)` 中间拖入 `XYZ` → `**boldXYZword**` / `[linkXYZtext](…)`(第 220 轮 A1,与格内粘贴相同)。格内拖入 Markdown 表格源码也只压成一行(粘贴按格子粘贴,
  拖放不做)。
- 落点在代码块里 → 按纯文本插入(与代码块里粘贴相同)。
- 本视图里的拖动(带 Markdown 源码的 `text/plain`)仍是移动,不按源码重新解析;别的 Markdown 编辑视图拖来的(带 `text/html`)按 HTML。

### 3. 整块拖动(块手柄)

- 拖动时显示块间指示线,放下后整块移到线所在的块边界(落点在别的块的文字中间也不拆开那个块)。
- 从别的编辑器用块手柄拖来的整块:目标编辑器同样显示指示线、落到块边界。

## 刻意差异 / 上游

- 上游 `@milkdown/plugin-cursor` 7.23.1 以 `onDrag: () => true` 建指示线插件,`prosemirror-drop-indicator` 0.1.3 / 0.1.4 的
  `handleDrop` 对所有拖放都挑最近的块边界接管插入(拖到段落文字里 → 成新一段 / 新列表项,紧凑列表写成松散;拖到标题末尾 → 文件开头)。
  Continuo 换掉 Crepe 光标特性里的这一个插件:同一指示线插件,`onDrag` 只认整块拖动(任一编辑视图的 `view.dragging.node` 是块节点的
  NodeSelection),其余拖放交还 ProseMirror 默认落点(`src/panels/Editor/milkdown-drop-indicator-guard.ts`)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/milkdown-drop-indicator-guard.ts` | `installBlockDropIndicator`:替换指示线插件(只接管整块拖动);`dropIndicatorDestroyGuard`(编辑器销毁后指示线迟到的隐藏不抛错) |
| `src/panels/Editor/milkdown-drag-drop-guard.ts` | `milkdownDragDropGuard`:落在被拖选区上不执行(`handleDrop`,规则复用 `codemirror-drag-drop-guard` 的 `dropAllowed`);`codeBlockDragDropGuard` / `installCodeBlockDragDropGuard`:落点在代码块里时在内嵌 CodeMirror 上接管同一规则与移动 / 复制 |
| `src/panels/Editor/milkdown-code-block-options.ts` | `codeBlockHost`:代码块 CodeMirror 所属的 ProseMirror 视图与内容起点 |
| `src/panels/Editor/milkdown-paste.ts` | `dropTextAsMarkdown`:编辑视图外拖来的纯文字按 Markdown 解析(只换默认 drop 的切片,`clipboardTextParser`) |
| `src/panels/Editor/MilkdownEditor.tsx` | 创建 Crepe 时安装上面三项 |
