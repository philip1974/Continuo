# markdown-editor-style

行为契约:**Markdown 编辑器(Milkdown / Crepe,Edit 与 Preview)的字体、阴影、字号、正文内边距跟随项目设计 token 与设置,窄宽下仍可读。**

## 行为

- 正文与标题用 `--wm-font-sans`,代码(代码块 / 行内代码)跟随编辑器字体 `--wm-editor-font-family`(设置 `editor.fontFamily`,缺省 `--wm-font-mono`;见 font-settings)(不再是 Crepe frame-dark 的 Noto Serif / Space Mono)。
- 浮层(工具条 / 菜单 / 提示)阴影用 `--wm-shadow-popover`,亮 / 暗各自取值(不再是暗色白辉光)。
- 字号跟随设置 `editor.fontSize`(Crepe ≥7.22 在 `.milkdown` 上写死 `--crepe-base-font-size`,本项目改回继承外层容器);
  `--crepe-base-font-size` 本身也由外层容器按设置写入、`.milkdown` 继承,代码块占位层与真实 CodeMirror 字号一致,
  懒创建 / 回收时高度不跳变。
- 正文内边距随编辑区宽度收缩(宽屏封顶 Crepe 原值 60px / 120px,窄宽最少 16px);Edit 模式左侧下限 88px,
  放得下块手柄(2×32px 按钮 + 2px 间距 + 16px 偏移 = 82px),窄宽下手柄不翻到右侧、不被裁;只读 Preview 无手柄,左侧同右侧。
- 表格按内容分配列宽,列不窄于最长单词(表头不在单词中间断开),放不下时横向滚动。
- 浮层不越出窗口:斜杠菜单(Crepe 只挂 flip + offset)追加「水平夹回视口」中间件,窄窗口(640 宽)光标靠右时左移到距右边 8px;
  斜杠菜单 / 选区工具条 / 链接气泡与输入框 `max-width: calc(100vw - 16px)` 兜底,菜单分组页签放不下时横向滚动。
- 代码块工具条键盘可见(WCAG 2.4.7):Crepe 的语言按钮 / 复制按钮只在 :hover 时显示;代码块内有焦点或按钮键盘聚焦(:focus-visible)
  时同样显示,按钮键盘聚焦画 `--md-focus-ring` 焦点环。只读 Preview 不能改语言,不显示语言按钮(Tab 不再停在看不见、无作用的按钮上),
  复制按钮保留。
- 正文里可 Tab 到的元素有焦点环(WCAG 2.4.7):只读 Preview 的链接(`a[href]`)、按钮、`tabindex ≥ 0` 元素与可横向滚动的宽表格
  (`.table-wrapper`,Chromium 把无可聚焦子元素的滚动容器纳入 Tab 顺序)。Crepe reset `.milkdown :focus-visible { outline: none }`
  盖过全局焦点环,`milkdown-font-override.css` 显式给回 1px `--md-focus-ring`(表格滚动容器画在内侧);非高对比主题下编辑区根
  (`.ProseMirror`,Preview tabindex=0)不画。高对比度沿用 `high-contrast.css` 的 2px 规则(表格滚动容器单独 2px),Preview 编辑区根
  (`[tabindex="0"]`)键盘聚焦时也画 2px —— 高对比度下焦点总可见。代码块里 CodeMirror 面板(`.cm-panel`)内的元素不在此列:
  ⇧⌘M 诊断列表(`ul[tabindex=0]`)焦点环同代码编辑器 1px 内嵌,诊断面板 ×、查找 / 替换面板按钮同代码编辑器 2px
  (见 `editor-language-commands` / `editor-find-widget`);排除写在 `:where()` 里,不改该规则特异性。
- 小号次要文字(斜杠菜单分组标题 h6、代码块预览标签如 mermaid「预览」)用 `--md-on-surface-variant`,不用 Crepe 的 on-surface 混 40%
  透明(亮色 4.27:1、高对比度浅色 4.03:1,< 4.5):四主题对 surface-container-low / container / container-high 文本 ≥ 4.5,高对比度 ≥ 7。
- 代码块的「当前行」(底色 / 当前行号色;高对比度为边框)只在该代码块获焦且可编辑时画:编辑时失焦的代码块不画(否则每块第 1 行
  都带底),只读预览不画(VSCode Markdown 预览没有当前行)。条件经编辑器根的 `cm-noActiveLine` 类(`code-editor-theme.ts`
  的 `codeBlockActiveLineGate`)表达,浅 / 深主题与 `high-contrast.css` 共用;普通代码编辑器失焦照画(VSCode
  `editor.renderLineHighlightOnlyWhenFocus` 默认 false)。
- 只读预览不画插入光标(第 283 轮 B1;VSCode Markdown 预览无插入光标):预览挂载即获焦(约定)使 `.ProseMirror-focused` 生效,
  Crepe Cursor 特性的虚拟光标(`prosemirror-virtual-cursor`)此前在 H1 左侧闪烁;`contenteditable=false` 下不显示,编辑模式照常
  (`milkdown-style-override.spec.ts`,真机 `tests/e2e/markdown-preview-mode.spec.ts`)。
- 正文文字选区(原生 `::selection`)同代码编辑器(源码模式 / 代码块,`code-editor-theme.ts`):编辑区获焦(`.ProseMirror-focused`)
  `--md-editor-selection`,失焦 `--md-editor-selection-inactive`(VSCode `editor.inactiveSelectionBackground`),四主题(含高对比度)
  取 theme.css 的值(第 238 轮 B 组 1:原用 Crepe 的 `--crepe-color-selected` = surface-container-highest,深色下几乎看不见,与源码模式
  不一致)。只改正文选区规则,`--crepe-color-selected` 变量本身不变(块菜单、引用竖条等仍用);强制颜色下浏览器把选区强制为系统
  Highlight,不受影响。节点选中(`.ProseMirror-selectednode`)、拖动块(`data-dragging`)、选中单元格(`.selectedCell`)与
  `ProseMirror-hideselection`(节点 / 单元格选区等不可见选区,由 ProseMirror / Crepe 自己画)时原生选区透明——写在获焦规则之后
  (同特异性后者胜;第 239 轮 A1-1:获焦规则盖过 Crepe 的透明规则,节点选中 / 选中单元格时多出一层蓝色选区)。单元格选区本身
  不可见、必带 hideselection,e2e 另在同步去掉根元素该类后断言 `.selectedCell` 内仍透明,单独钉住 `.selectedCell` 规则(第 240 轮 A1-2)。
- 公式原文(KaTeX 未加载 / 排队补渲时)与 KaTeX 错误原文用代码字体 `--wm-editor-font-family`(缺省 `--wm-font-mono`),跟随 `editor.fontFamily`。
- 列表序号 / 圆点 / 勾选框盒高度与行高按段落同一公式(1.5em 行高 + 上下 4px)随字号计算,任意字号下与首行文字对齐(Crepe 固定 32px 只在 16px 时对齐)。
- 序号放不下 24px 盒宽(`123456.`)时向左伸出,不盖住正文(第 214 轮 B2;同浏览器 `list-style-position: outside` 标记、GitHub /
  VSCode 预览);放得下时位置不变,正文列不随序号位数变化(盒宽至少 24px、按内容增长、右对齐)。向左伸出的部分不被滚动容器裁掉
  (第 215 轮 A1-3:窄宽预览左内边距下限 16px,`123456.` 被裁):`milkdown-list-lead.ts` 把全篇最长有序序号(数字 + 句点)的字符数写到
  编辑区根的 `--continuo-list-label-chars`,编辑 / 预览左内边距至少「字符数 × 0.65em − 24px」,九位序号在任何宽度 / 字号下都放得下;
  没有有序列表、或序号伸出量小于原内边距时(如 13px 下三位以内)位置不变;大字号窄宽下三位序号也会伸出原内边距,此时左内边距随之加大。
- 列表项首块是标题 / 引用 / 围栏代码块(`- # 标题`、`- > 引用`)时(第 214 轮 B1):Milkdown 的 list_item 内容是 `paragraph block*`,
  解析时在首块前补一个空段落 —— 序号 / 圆点对齐这行空行,首块首行在约 60px 下方。只读预览里这个空段落不显示
  (`milkdown-list-lead.ts` 加类,只改显示、不改文档),标记下移到首块首行的垂直中心(GitHub / VSCode 预览标记与首块首行对齐;
  标题按 Crepe 的上外边距 / 行高计算,引用 4px,代码块按预览工具条(无语言按钮)实测)。编辑模式照常显示这行空行、标记与它对齐
  (第 215 轮 A1:编辑模式也隐藏时浏览器的光标移动 / 点击跳过它,`- # Head` 前无法再加一段文字;光标移入才显示又会在预览 → 编辑
  后自己冒出来、版面跳动):可点击 / 用 ← 进入并输入,写出 `- intro` + `  # Head`;隐藏与否只看模式,与选区无关。

## Modules

| File | Role |
|---|---|
| `src/styles/milkdown-font-override.css` | Crepe 变量 / 字号 / 内边距 / 表格布局覆写(在 Crepe 主题 CSS 之后 import) |
| `src/panels/Editor/milkdown-floating-clamp.ts` | 斜杠菜单水平夹回视口的 floating-ui 中间件 |
| `src/panels/Editor/milkdown-list-lead.ts` | 列表项首块前 schema 补的空段落加 `continuo-list-lead-empty` 类(CSS 只在预览隐藏);最长有序序号字符数写到 `--continuo-list-label-chars` |
| `src/panels/Editor/MilkdownEditor.tsx` | 外层容器按 `editor.fontSize` 写 `font-size` 与 `--crepe-base-font-size` |

## Specs

| File | 覆盖 |
|---|---|
| `milkdown-style-override.spec.ts` | 覆写 CSS 的声明契约(变量接 token、字号继承、内边距 clamp / 手柄下限 / 最长序号下限、表格 auto 布局、列表序号盒随字号、长序号向左伸出、首块前空段落只在预览隐藏与标记按首块类型下移、小号次要文字四主题对比度、正文选区获焦 / 失焦用编辑器选区 token 且高对比度不另盖) |
| `list-lead-empty.spec.tsx` | 真实 Crepe(jsdom):首块为标题 / 引用 / 代码块的项补的空段落带类,段落首块 / 只有空段落的项不带;类与选区 / 只读切换无关,打字后去掉;最长有序序号字符数(含嵌套、无有序列表不写、随文档更新) |
| `floating-viewport-clamp.spec.tsx` | 斜杠菜单夹回视口中间件(放得下不动 / 右越界左移 / 超宽贴左)、接入 BlockEdit.slashMenu、浮层 max-width 兜底 |
| `wrapper-font-size-var.spec.tsx` | 外层容器同时写入字号与 `--crepe-base-font-size` |
| `code-block-active-line.spec.ts` | 代码块当前行条件:失焦 / 只读带 `cm-noActiveLine`,获焦可编辑不带;普通代码编辑器主题不带 |
| `tests/e2e/markdown-editor-style.spec.ts` | 真实 Electron 计算样式:字体、字号随设置(含代码块占位层)、窄宽内边距与块手柄位置、表头不断词、有序列表序号与首行文字同一行(10 / 28px)、首块为标题 / 引用 / 代码块时预览标记与首块首行垂直居中、编辑模式与补的空行对齐(× 13 / 28px)、编辑模式空行可见且点击 / ← 进入输入后保存、编辑 → 预览 → 编辑不跳动、六位序号不盖正文且一位序号与正文位置不变、窄宽编辑 / 预览九位序号不被裁且短序号文档左内边距不变、代码块当前行(浅 / 深:失焦 / 预览透明、获焦画、Source 失焦照画) |
| `tests/e2e/markdown-preview-copy-focus.spec.ts` | 预览里 Tab 到链接 / 宽表格:计算后的 outline 为 1px solid |
