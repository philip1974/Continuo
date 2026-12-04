# 可点击控件统一手形光标

VSCode:按钮(`.monaco-button`)、状态栏项、动作栏图标、列表行等可点击控件一律 `cursor: pointer`;编辑器 / 终端 /
输入框保持文本光标。

Continuo 的 design 组件(Button / IconButton / MenuItem / TabNav / Tabs / SegmentedControl / Switch / NavRailButton)
各自已写 `cursor: pointer`,但 Tailwind v4 preflight 不再给 `<button>` 手形光标:少量注释说明过理由的原生按钮
(状态栏「Copy MCP config」、设置页左侧分类、插件市场热门标签等)悬停时是默认箭头,与其它控件不一致。

行为契约(`pointer-cursor.spec.ts`,CSS 契约):

1. **基础层一处定义**:`src/styles/theme.css` 的 `@layer base` 给 `button:not(:disabled)` 与
   `[role="button"]:not([aria-disabled="true"], [data-disabled])` 设 `cursor: pointer`。基础层低于 design 组件层与 Tailwind
   utilities,组件 / 调用点显式写的光标(如 `cursor-default`、禁用态 `default`)照常覆盖。
2. **禁用控件不是手形**:选择器排除 `:disabled` / `aria-disabled="true"`(如搜索模式下禁用的设置分类按钮)。
   **无动作的 `role=button`** 标 `data-disabled`(如状态栏分支项)同样排除:照 VSCode `statusbarpart.css` 无命令的状态栏项
   挂 `.disabled` → `cursor: default`,仍是 `role=button`、仍在状态栏方向键导航里(故不用 `aria-disabled`)。HC 悬停虚线框
   同样不画(`high-contrast.css`,VSCode `a:hover:not(.disabled)`)。状态栏 footer 设 `cursor-default`(VSCode
   `.part.statusbar { cursor: default }`):非按钮项是箭头而非文字光标,按钮上的 pointer 照常胜出。
   e2e:`tests/e2e/statusbar-git-branch.spec.ts`。
3. **不波及文本区域**:规则只命中按钮语义元素,不含 `input` / `textarea` / `[contenteditable]` / 编辑器 / 终端。
4. **禁用控件是默认箭头,不是 `not-allowed`**(第 244 轮):design 组件(Button / IconButton / MenuItem / TabNav /
   SegmentedControl / Switch / NavRailButton / Input)禁用态 `cursor: default`,照 VSCode `button.css`
   `.monaco-button.disabled`、`actionbar.css` `.action-item.disabled`、`toggle.css` `.monaco-custom-toggle.disabled`
   均为 `cursor: default`(禁用的原生输入框同为箭头)。
5. **列表行是手形**(第 244 轮):资源管理器树行、调试变量行与「加载更多」`cursor-pointer`,照 VSCode `list.css`
   `.monaco-list.mouse-support .monaco-list-row { cursor: pointer }`(搜索结果 / 大纲 / Quick Open 行早已如此,`picker-row.ts`)。
   行内重命名框仍是文本光标。单测:`explorer-tree/file-row-focus-style.spec.ts`、
   `51-debug-breakpoint-ui/debug-panel-navigation.spec.tsx`;e2e:`tests/e2e/pointer-cursor-rows.spec.ts`。
