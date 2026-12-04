# 编辑器光标样式 / 宽度 / 闪烁(VSCode editor.cursorStyle / cursorWidth / cursorBlinking)

行为契约:**代码编辑器、Markdown 源码模式、冲突比较与搜索编辑器结果区的光标默认是 2px 竖线(此前 CodeMirror 默认 1.2px,屏幕共享 / 高分屏下
几乎看不见);设置页「编辑器」可改光标样式(竖线 / 块 / 下划线 / 细竖线 / 空心块 / 细下划线)、竖线宽度(0 = 默认 2px,最宽一个字符)、
闪烁方式(闪烁 / 平滑 / 渐隐 / 伸缩 / 不闪烁),改动即时生效。Markdown 编辑模式(原生光标)同步形状与是否闪烁;其中的代码块(CodeMirror)
与代码编辑器相同。**

## 对照 VSCode

- `src/vs/editor/common/config/editorOptions.ts`:`cursorStyle`(line / block / underline / line-thin / block-outline /
  underline-thin,默认 line)、`cursorWidth`(默认 0,「cursorStyle 为 line 时的宽度」)、`cursorBlinking`(blink / smooth / phase /
  expand / solid,默认 blink)。
- `src/vs/editor/browser/viewParts/viewCursors/viewCursor.ts`:line 宽 = `cursorWidth > 0 ? cursorWidth : 2`,且不超过半角字符宽;
  line-thin 1px;block / block-outline / underline* 宽度取光标后那个字的实际宽(全角字占整字宽;制表符 / 宽度 < 1 退回半角宽),
  underline 2px、underline-thin 1px;block 是实心光标色块(`editorCursor.foreground`),块内以背景色(`editorCursor.background`,
  缺省编辑器背景)重画光标下的字。
- `viewCursors.css`:smooth / phase / expand 关键帧(0.5s alternate);blink 亮 / 灭各 500ms;solid 不闪。

**刻意差异**:非竖线样式(block / block-outline / underline / underline-thin)由自己的光标层画,块内放光标后的字撑出宽度
(CodeMirror 光标元素不含文字,它自己的光标在这些样式下透明、仍留在 DOM;第 199 轮前空心块 / 下划线固定 `1ch`,全角字上只有半角宽);
block 为 `--md-on-surface` 实心块 + `--md-surface` 重画的字,block-outline 为内缩 1px outline(不占宽度)、underline* 为底边,两者块内字透明;
重画的字不带语法样式(粗 / 斜体),行尾 / 空白(含 tab)画一个半角宽的块;强制颜色下 CanvasText 块 + Canvas 字;闪烁不随光标移动重新开始;Markdown 编辑模式(ProseMirror 原生光标)只同步 `caret-shape`(竖线 / 块 / 下划线)
与 `caret-animation`(solid = 不闪烁),宽度与平滑类动画原生光标做不到。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/settings/core-setting-specs.ts` | `EDITOR_CURSOR_STYLE` / `EDITOR_CURSOR_WIDTH` / `EDITOR_CURSOR_BLINKING`(编辑器 tab 外观组) |
| `src/panels/Editor/codemirror-cursor.ts` | `editorCursor(options)` CodeMirror 扩展(block 另挂光标层)、`blockCursorGlyph`、`lineCursorWidthPx`、`nativeCaretStyle`、`useEditorCursorOptions` |
| `src/panels/Editor/CodeEditor.tsx` / `ConflictDiffPanel.tsx` / `src/panels/SearchEditor/SearchEditor.tsx` | 光标 Compartment,设置变化 reconfigure(搜索编辑器结果区:第 265 轮 B 组,规范见 `search-editor/view.spec.tsx`) |
| `src/panels/Editor/MilkdownEditor.tsx` | 原生光标的 caret-shape / caret-animation |
| `src/panels/Editor/milkdown-code-block-options.ts` | Markdown 编辑模式代码块(Crepe 自建 CodeMirror)的光标 + 缩进扩展,追加进 `codeBlockConfig` 扩展列表,变化时换掉该项(Milkdown 节点视图据此重配所有已挂载代码块);basicSetup 换成多光标鼠标同代码编辑器的版本 |

## 规范文件

- `editor-cursor-options.spec.tsx`
- `markdown-code-block-options.spec.ts`(第 266 轮 B 组):真实 Crepe 代码块按 editor.cursor* / 缩进(`insertSpaces=false`、`tabSize=8` → Enter 再 Tab
  两级都是制表符、tab 宽 8;cursorWidth 5 → 5px、solid 不闪);设置变化即时重配已挂载代码块(文档保留)、之后新建的代码块同样;⌥ 单击加光标

## 关键行为

1. 三个设置:VSCode 同 id / 取值 / 默认值,编辑器 tab 注册,选项与说明三语。
2. 竖线宽度:cursorWidth 0 → 2px,n → npx(不超过 1ch;小数截断取整 2.5 → 2、0.5 → 0 → 2px,同 VSCode EditorIntOption `r | 0`);细竖线 1px;块类 / 下划线类 → 光标后的字宽(最小一个半角宽)。
3. 真实 CodeMirror:默认光标规则是 2px(不再是 1.2px);block 实心色块 + 块内背景色字(亮 / 暗 / 高对比度主题下块与底色、
   字与块对比度都 ≥ 3:1;此前白底差值混合在亮色主题下与底色混不到一起,空位几乎看不见);underline 2px 底边;闪烁周期 1000ms,solid → 0(不闪);
   smooth / phase / expand 用各自关键帧。
4. 代码编辑器与冲突比较经 Compartment 即时切换;Markdown 编辑模式 caret-shape:block* → block,underline* → underscore,其余 bar;
   solid → caret-animation: manual。

## e2e

`tests/e2e/presentation-mode.spec.ts`:代码编辑器光标 2px;改 cursorWidth 3 → 3px;改样式 underline → 光标层 2px 底边、CodeMirror 光标无左边框;
block 在亮 / 暗 / 高对比度主题下像素采样:行尾空位的块与底色、块内字与块的对比度 ≥ 3:1。
`tests/e2e/search-editor-cursor-tab-size.spec.ts`:搜索编辑器结果区光标 2px → cursorWidth 5 → 5px → block 块状光标。
`tests/e2e/markdown-code-block-editor-options.spec.ts`:Markdown 编辑模式代码块光标 5px / tab 宽 8 / Enter 再 Tab 插制表符,改设置即时 3px / tab 宽 2;
⌥ 单击加光标、⌘ / Ctrl 单击不加。
`tests/e2e/editor-gutter-selection-cursor.spec.ts`:underline / block-outline 在「文」前宽 = 「文」字宽、在 `a` 前 = `a` 字宽。
