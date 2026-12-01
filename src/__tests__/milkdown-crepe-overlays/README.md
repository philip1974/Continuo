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

## 刻意差异 / 未改

- 浮层显示期间编辑器被移到另一个窗口:已挂的监听留在原窗口直到浮层关闭(移动本身需要离开编辑器操作,浮层随之关闭)。
- 未启用的上游组件不改:图片块(Continuo 关了 `ImageBlock`)的缩放 pointermove / pointerup、Crepe 顶栏(`top-bar`,未启用)的
  点外面关闭。上游 `plugin-slash` / `plugin-tooltip` 判断「焦点在浮层里」用主窗 `document.activeElement`、`plugin-block`
  拖出窗口判断用主窗 `innerWidth`:这几个浮层不取焦点 / 只影响拖出窗口边界的收尾,未见可感知的问题,不改。

## Specs

| File | 覆盖 |
|---|---|
| `crepe-overlays.spec.ts` | milkdown-patched project(打过补丁的真实 Crepe,jsdom;iframe 模拟子窗、把编辑器 DOM 搬进去):子窗里斜杠菜单 ↓ / Enter(执行高亮项、不拆段)/ Esc,主窗按键不作用;移回主窗照常、子窗不再收;语言选择器子窗点外面关闭、Tab 到项 Enter 改语言、移回主窗照常;表格行句柄拖放(放下行移动、预览收起;取消不残留);链接气泡子窗点外面关闭;分隔线后光标(引用里 / 文末 / 已有空段不多建);再次打开 / 过滤后高亮第一项;补丁锚点、上游未修、对不上报错、三处注册 |
| `tests/e2e/markdown-popout-overlays.spec.ts` | 真实 Electron:编辑器组移到新窗口后,子窗里斜杠菜单 ↓ / Esc / 再次打开第一项 / Enter 执行(磁盘 `para\n\n# Title`);语言选择器点外面关闭、Tab + Enter 改语言;表格行句柄拖放行移动、预览不残留 |

## Modules

| File | Role |
|---|---|
| `scripts/vite-milkdown-link-href.ts` | `CREPE_SLASH_REWRITES`(斜杠菜单 keydown 窗口、高亮重置、分隔线落点)、`CODE_BLOCK_REWRITES`、`TABLE_BLOCK_REWRITES`(拖放)、`LINK_TOOLTIP_OUTSIDE_REWRITES`;renderer 构建、dev 预打包(esbuild)与 vitest 同一插件 |
