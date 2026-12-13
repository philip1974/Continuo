# milkdown-crepe-overlays

行为契约:**Markdown 编辑模式(Milkdown / Crepe)的浮层 —— 斜杠菜单、代码块语言选择器、表格行 / 列拖放、链接气泡 —— 在 popout
子窗里与主窗一样可用;斜杠菜单每次打开从第一项开始,插入分隔线后光标停在分隔线后的空段。**

## 背景(第一百三十五轮审计 B 组)

- B1(中):编辑器组移到新窗口(`workbench.action.moveEditorGroupToNewWindow`)后,上游挂在主窗全局 `window` / `document` 上的
  监听收不到子窗的事件(dockview 把面板 DOM 搬进子窗文档,编辑器实例不重建):
  - 斜杠菜单(`@milkdown/crepe` `feature/block-edit/menu/component.tsx`,window 捕获阶段 keydown):↓ 不移高亮、Enter 落到编辑器
    拆段(磁盘 `para\n\n/\n\n/`)、Esc 不关菜单;
  - 代码块语言选择器(`@milkdown/components` `code-block/view/components/language-picker.tsx`):点外面不关(window click);
    Tab 到语言项按 Enter 无效(读的是主窗 `document.activeElement`);
  - 表格行 / 列句柄拖放(`table-block/view/drag.ts`,window 上的 dragover / dragend / drop):行不移动、拖动预览残留;
  - 链接气泡(`link-tooltip`,document 捕获阶段 pointerdown):编辑时点外面不关(同源问题,一并核对时发现)。
- B4(低,上游同源):斜杠菜单「分隔线」(`menu/config.ts`:清空当前块后 `addBlockTypeCommand` 插入 hr)插入后光标落进下一块
  开头(`> q1` 末尾回车 `/` 分隔线 → 接着打字进了下一段)。
- B5(低,上游同源):斜杠菜单只在高亮越界时重置(`menu/component.tsx`),再次打开保留上次的高亮,`/` 后直接回车执行上次的项。

第一百八十五轮审计 B 组(块级交互):

- B1(中低):斜杠菜单「公式」(`menu/config.ts`:清空当前块后 `addBlockTypeCommand` 插入 LaTeX 代码块)插入后光标落进下一块开头
  (`alpha\n\nbeta`,alpha 后回车 `/` 选公式回车输入 Z → `Zbeta`)。
- B2(低):表格单元格里的斜杠菜单(`menu/index.ts` 的 `shouldShow` 只排除代码块与列表)多数项放不进单元格:标题 / 引用 / 列表 /
  代码块无效,分隔线 / 公式 / 表格插到表格外。
- B3(中低,键盘):代码块语言选择器(`language-picker.tsx`)Esc 只清过滤词、关不掉;键盘 Enter 选中后不关,焦点掉到 body;
  语言项 `role="listitem"` 挂在 `role="listbox"` 下,语言按钮无 `aria-haspopup` / `aria-expanded`。
- B4(低,a11y):选区浮动工具条(`toolbar/component.tsx`)按钮只认 pointerdown,读屏 / 键盘激活无效;无按下状态;容器无角色。
- B5(低,a11y):斜杠菜单(`menu/component.tsx`)无 listbox / option 语义,编辑区不指向高亮项。
- B6(低,a11y):块手柄「+」与拖动手柄(`handle/component.tsx`)是无角色、无名称的 div。

参照:VSCode 辅助窗口里的组件按所在窗口挂监听(`dom.getWindow(element)` / `getActiveWindow()`);Typora / Notion 插入分隔线后
光标在其后的新空段;VSCode 快速选择 / 建议列表每次打开、每次过滤都高亮第一项。

## 行为(`scripts/vite-milkdown-link-href.ts` 构建期补丁 8 / 9)

- 斜杠菜单打开时把 keydown(捕获阶段)挂在编辑器所在窗口(`view.dom.ownerDocument.defaultView`),关闭 / 卸载时从挂上的那个
  窗口摘下;子窗里 ↑↓←→ / Enter / Esc 照常,主窗的按键不作用于子窗里的菜单。
- 代码块语言选择器打开时把「点外面关闭」挂在按钮所在窗口,关闭 / 卸载时摘下;语言列表的 Enter 读事件所在文档的焦点元素。
- 表格行 / 列拖放:dragover / dragend / drop 在拖动开始(句柄 dragstart)时挂在句柄所在窗口(换窗口则先从旧窗口摘下),卸载时
  摘下;子窗里放下 → 行 / 列移动,取消 → 预览收起。
- 链接气泡:开始编辑时把「点外面关闭」挂在编辑器所在文档,停止时从该文档摘下。
- 编辑器在主窗与子窗间来回移动:以上都在下一次打开 / 拖动 / 编辑时按当时所在窗口重挂。
- 斜杠菜单每次打开、每次过滤词变化后高亮回到第一项(菜单滚回顶部)。
- 斜杠菜单「分隔线」:清空当前块后插入分隔线,光标放在分隔线后的空段;紧跟着的不是空段落则在分隔线后新建一个(在引用 / 列表项
  里同样建在容器内),与插入同一事务。

## 行为(第一百八十五轮,同一构建期补丁)

- 斜杠菜单「公式」:清空当前块后就地换成 LaTeX 代码块(`setBlockTypeCommand`,同「代码块」项与 `$$ ` 输入规则),光标在块内,
  接着输入进公式块(CodeMirror 编辑区随 ProseMirror 选区获焦)。
- 表格单元格里不弹斜杠菜单,`/` 作为普通字符(与第一百六十一 / 一百六十二轮口径一致:单元格里放不进的结构不触发;单元格只能放
  一段行内内容,菜单里没有能在格内生效的项,故整个菜单不弹,不做「只显示可用项」)。块手柄在表格里本就不出现(上游 `filterNodes`)。
- 代码块语言选择器:搜索框或语言项上按 Esc → 关闭,焦点回到语言按钮(VSCode 下拉 / 快速选择关闭后焦点回到触发处);键盘 Enter
  选中 → 改语言、关闭,焦点进代码块编辑区;鼠标点语言项同样关闭后焦点进代码块编辑区(此前留在被卸载的项上、掉到 body)。语言按钮
  `aria-haspopup="listbox"` + `aria-expanded`;语言项与「无结果」项 `role="option"`(后者 `aria-disabled`)。
  选中后的聚焦推迟到 Vue 按新语言重算预览、更新代码区之后(`nextTick`):代码块处于「仅预览」时代码区(`.codemirror-host.hidden`)
  隐藏,同步聚焦无效会掉到 body(第一百八十六轮 A1 复审:mermaid 仅预览换成 JavaScript 后输入丢失);换成无预览的语言 → 代码区
  显示出来后聚焦编辑区;新语言仍有预览、代码区继续隐藏 → 焦点退回语言按钮(同 Esc)。
  搜索框组字中(`isComposing` 或 keyCode 229)按 Esc 交给输入法:不关闭、不清过滤词(第 287 轮 B 组:上游 `onSearchKeydown`
  Esc 无条件清空过滤词;同链接气泡 / 斜杠菜单的组字口径,VSCode 组字中 Esc 只取消组字)。语言列表的 Enter 只在语言项(不可编辑)
  上处理,无组字,不需要判断。
- 选区浮动工具条:容器 `role="toolbar"` + 名称(三语 `panels.editor.md.toolbar.label`);按钮 `aria-pressed` 随当前状态;只认
  pointerdown 的按钮另接 click(仅 `detail === 0`:键盘 Enter / Space 与读屏激活,鼠标点击已由 pointerdown 处理,不重复执行;
  同第七十二轮表格按钮 / 任务勾选框)。
- 斜杠菜单 ARIA:列表容器 `role="listbox"` + 名称(`panels.editor.md.slash.menu`),每组 `role="group"` + 组名、组内 `ul`
  `role="none"`、组标题 `aria-hidden`,项 `role="option"` + 唯一 id + `aria-selected`(高亮项);只供指针的分组标签栏
  `aria-hidden`(键盘用 ←→ 切组)。菜单打开时编辑区(ProseMirror 根,`role="textbox"`)设 `aria-haspopup="listbox"`、
  `aria-autocomplete="list"`、`aria-controls`(列表 id)与 `aria-activedescendant`(高亮项 id),随高亮移动,关闭 / 卸载时移除
  (照 VSCode 建议列表 `editor.setAriaOptions({ activeDescendant })` → textArea 的 `aria-activedescendant` / `aria-haspopup` /
  `aria-autocomplete`)。属性直接写在编辑区 DOM 上:ProseMirror 只增删自己经 `attributes` 设过的属性,不碰其它属性。
- 块手柄:「+」与拖动手柄 `role="button"` + 三语名称(`panels.editor.md.handle.add` / `.drag`,含 `title`);「+」另接
  `detail === 0` 的 click(读屏激活;同第一百一十四轮链接气泡按钮)。文案经 BlockEdit / Toolbar 特性配置的 `continuo*` 项传给补丁。

## 刻意差异 / 未改

- 斜杠菜单打开时编辑区不设 `aria-expanded`:编辑区角色是 `textbox`,ARIA 1.2 不允许其带 `aria-expanded`(axe aria-allowed-attr);
  VSCode 同样只设 `aria-activedescendant` / `aria-haspopup` / `aria-autocomplete`。
- 块手柄只在指针悬停块时出现,不进 Tab 序列(不加 tabindex);键盘用户用 `/` 打开斜杠菜单。拖动手柄 `role="button"` 仅提供名称,
  无点击动作(拖动只能用指针)。
- 语言选择器 Esc 不再「先清过滤词、再按一次关闭」:一次 Esc 直接关闭(VSCode 快速选择同)。

- 浮层显示期间编辑器被移到另一个窗口:已挂的监听留在原窗口直到浮层关闭(移动本身需要离开编辑器操作,浮层随之关闭)。
- 未启用的上游组件不改:图片块(Continuo 关了 `ImageBlock`)的缩放 pointermove / pointerup、Crepe 顶栏(`top-bar`,未启用)的
  点外面关闭。上游 `plugin-slash` / `plugin-tooltip` 判断「焦点在浮层里」用主窗 `document.activeElement`、`plugin-block`
  拖出窗口判断用主窗 `innerWidth`:这几个浮层不取焦点 / 只影响拖出窗口边界的收尾,未见可感知的问题,不改。

## Specs

| File | 覆盖 |
|---|---|
| `crepe-overlays.spec.ts` | milkdown-patched project(打过补丁的真实 Crepe,jsdom;iframe 模拟子窗、把编辑器 DOM 搬进去):子窗里斜杠菜单 ↓ / Enter(执行高亮项、不拆段)/ Esc,主窗按键不作用;移回主窗照常、子窗不再收;语言选择器子窗点外面关闭、Tab 到项 Enter 改语言、移回主窗照常;表格行句柄拖放(放下行移动、预览收起;取消不残留);链接气泡子窗点外面关闭;分隔线后光标(引用里 / 文末 / 已有空段不多建);再次打开 / 过滤后高亮第一项;补丁锚点、上游未修、对不上报错、三处注册 |
| `crepe-overlays.spec.ts`(第一百八十五轮) | 斜杠菜单「公式」后光标在 LaTeX 代码块内、打字不进下一段;空单元格里 `/` 不弹菜单(表格外照常);语言选择器 Esc(搜索框 / 语言项)关闭并把焦点交给语言按钮、键盘 Enter 选中后关闭、ARIA;工具条 role=toolbar + 名称、aria-pressed、detail 0 的 click 执行而鼠标 click 不重复;斜杠菜单 listbox / group / option / aria-selected 与编辑区 aria-activedescendant / aria-controls 随高亮、关闭后移除;块手柄角色与名称;工具条补丁锚点(主入口与子路径入口);仅预览的 LaTeX 块选 JavaScript → 点击处理里不同步聚焦、代码区显示后聚焦编辑区,选 LaTeX(仍隐藏)→ 聚焦语言按钮(第一百八十六轮);搜索框组字中 Esc(isComposing / keyCode 229)过滤词保留、不关闭(第 287 轮) |
| `tests/e2e/markdown-block-overlays.spec.ts` | 真实 Electron:斜杠菜单「公式」后输入 Z 进公式块(磁盘 `alpha\n\n$$\nZ\n$$\n\nbeta`);单元格里 `/` 不弹菜单;语言选择器 Esc 关闭且语言按钮获焦、键盘选 Python 后输入 Q 进代码块、鼠标选 Rust 后同样;mermaid 块仅预览时选 JavaScript 后输入 Z 进代码块、再选 LaTeX(代码区仍隐藏)焦点在语言按钮;搜索框 `py` 后 CDP 组字 `ㅎ` 中按 Esc(keyCode 229)→ 不关、上屏后 `pyㅎ`,之后 Esc 关闭(第 287 轮);工具条读屏激活加粗、aria-pressed;斜杠菜单 listbox / aria-activedescendant;块手柄「+」读屏激活打开斜杠菜单 |
| `tests/e2e/markdown-popout-overlays.spec.ts` | 真实 Electron:编辑器组移到新窗口后,子窗里斜杠菜单 ↓ / Esc / 再次打开第一项 / Enter 执行(磁盘 `para\n\n# Title`);语言选择器点外面关闭、Tab + Enter 改语言;表格行句柄拖放行移动、预览不残留 |

## Modules

| File | Role |
|---|---|
| `scripts/vite-milkdown-link-href.ts` | `CREPE_SLASH_REWRITES`(斜杠菜单 keydown 窗口、高亮重置、分隔线 / 公式落点、单元格不弹、ARIA、块手柄)、`CREPE_TOOLBAR_REWRITES`(工具条,主入口与 `feature/toolbar` 子路径入口)、`CODE_BLOCK_REWRITES`、`TABLE_BLOCK_REWRITES`(拖放)、`LINK_TOOLTIP_OUTSIDE_REWRITES`;renderer 构建、dev 预打包(esbuild)与 vitest 同一插件 |
