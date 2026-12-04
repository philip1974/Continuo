# CSS 颜色色块与取色器(editor.colorDecorators)

第七十七轮审计 B 组:CSS 里的颜色值只是文字,看不出是什么颜色,也没法取色。VSCode `editor.colorDecorators` 默认 `true`
(`editorOptions.ts`),`editor.colorDecoratorsActivatedOn` 默认 `clickAndHover`;颜色来自 css-language-features
(vscode-css-languageservice `findDocumentColors` / `getColorPresentations`),色块样式见 `colorPicker.css`
`.colorpicker-color-decoration`,写回格式按 `ColorPickerModel.guessColorPresentation`。

1. **哪些颜色**:hex 3 / 4 / 6 / 8 位;`rgb()` / `rgba()` / `hsl()` / `hsla()` / `hwb()`(逗号分隔 3–4 个值,或空格分隔 3 个值加
   `/ alpha`;分量越界、个数不对的不算);声明值里的命名色(148 个,不区分大小写;`transparent` / `currentColor` 不算)。注释、字符串、
   选择器、属性名里的同名文字不算。CSS / SCSS / Sass / LESS,以及 HTML 的 `<style>` 与 `style` 属性。
2. **色块**:颜色值前一个 0.8em 方块(VSCode 尺寸,随字号缩放),背景 = 该颜色(含 alpha),0.1em 边框 `--md-color-decorator-border`
   (亮色 / 高对比度亮 `#000`,暗色 / 高对比度暗 `#eee`,浅色色块也看得清)。色块不占文档位置:光标停在颜色开头时画在色块左侧,
   方向键不在色块上多停;`aria-hidden`。自动换行时色块不和颜色值拆到两行(VSCode 色块是 `noBreakWhitespace` 注入文字,与后面的字符
   不断开;这里色块与颜色值第一个字符包在 `white-space: pre` 的 span 里)。
3. **取色**:按下色块打开取色器(原生 `<input type="color">` → 系统取色面板),不移动光标、不改选区;编辑器获焦(VSCode 点颜色装饰
   即点进正文,`focusTextArea`;焦点原在资源管理器等处时,随后的 ⌘Z 撤销的是取色)。改色即时改写文本,是普通编辑
   (VSCode `updateEditorModel`:`executeEdits` + `pushUndoStop`):一次取色的第一次改色新开一步撤销(不并进之前的打字),拖动的中间值
   并进同一步 —— 撤销一次还原到取色前(取色面板开着时撤销同样)、重做回到取色结果,取色前的编辑照常可撤销 / 重做。编辑器里有别的
   改动(打字、撤销 / 重做)或选区变了 → 取色结束(VSCode 取色悬停在内容变化时关闭),面板之后的改动不再写回;之后的打字是另一步。
   只读视图(冲突比较左侧磁盘版本等)照样显示色块、可打开取色器,但改色**不写回**文本(VSCode `executeEdits` 只读时不改模型;
   第二百六十轮 B 组:此前改写了只读侧文本)。
4. **写回格式**:按原文写法 —— hex 仍 hex(带 alpha 写 8 位)、`rgb()` 仍 `rgb()`(alpha 不为 1 写 `rgba(r, g, b, a)`)、`hsl()` 仍
   `hsl()`、`hwb()` 仍 `hwb()`;命名色写 `rgb()`(VSCode 取第一种写法)。alpha 保留原值。
5. **设置**:`editor.colorDecorators`(编辑器 → 外观,布尔,默认开;三语说明照 VSCode),改设置即时生效。

刻意差异:原生取色器没有 alpha 通道 → alpha 不能在取色器里改;只点击打开(不提供悬停弹出与 `editor.colorDecoratorsActivatedOn`);
取色器里不能切换写法;`lab()` / `lch()` / `oklab()` / `oklch()` / `color()` 不识别;3 / 4 位 hex 与 alpha 为 1 的 `hsla()` 写回同族
(VSCode 前缀匹配不上会改写成 `rgb()`)。只装饰可视范围(VSCode `editor.colorDecoratorsLimit` 默认 500)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/css-color.ts` | 颜色解析(hex / 函数 / 命名色)、四种写法、按原文写回(移植自 vscode-css-languageservice / vscode) |
| `src/panels/Editor/codemirror-color-decorators.ts` | `findColors(state, from, to)`(语法树,含 HTML style 属性覆盖层)、色块 widget、取色会话 |
| `src/panels/Editor/codemirror-basic-setup.ts` | 挂进 basicSetup,读设置并订阅变化 |
| `src/plugins/settings/core-setting-specs.ts` / `src/core-plugins/EditorTabPlugin.ts` | `EDITOR_COLOR_DECORATORS` |
| `src/styles/theme.css` | `--md-color-decorator-border`(四套主题) |

## 规范

- `color-decorators.spec.tsx`:各格式识别与非颜色排除、SCSS / LESS / HTML / JS、解析分量、写回格式(含刻意差异)、编辑器里色块位置与
  背景、点色块不动光标 / 即时写回 / 撤销一次还原、只读视图不写回、取色面板开着时撤销 / 重做(审计 `.b{}` 场景)、取色中打字、取色前后打字不并进、
  色块与值不可断开、设置热切、设置项与三语
- e2e `tests/e2e/editor-color-decorators.spec.ts`:真实渲染的色块与颜色、点击取色写回、撤销;取色面板开着时撤销 / 重做顺序;自动换行
  下色块与值同行;四套主题截图
