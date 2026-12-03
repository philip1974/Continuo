# 动画落点契约 (M3)

行为契约——用户在主窗口操作时应感知到:

## 落点 ① · Tab active indicator

- 同一 group 内切换 tab,**底部蓝色 indicator 平滑滑过**而非闪现。
- 跨 group 不共享 indicator(避免"飞越"两个区域)。tab 拖到别的组后,indicator 归新组(dockview 复用 tab DOM,换组时重挂载到新组的 layoutId);
  回原组点剩下的 tab、在新组里切 tab 都只在本组内滑动。
- tab 标题**没有**跨组「飞行」动效(VSCode 同样没有;dockview 换组不重挂载 tab,共享布局动画本就无从触发)。
- indicator 用 spring(stiffness 500 / damping 35)。

## 落点 ② · Panel 进场

- 新增 panel 时,内容**只淡入**(220ms,ease `[0.32, 0.72, 0, 1]`);退场只淡出。**不缩放、不位移**(初始 / 动画中 / 结束 /
  关闭中面板根都没有 CSS transform):面板里的编辑器 / 终端按布局测量,祖先 scale 让屏幕矩形与布局像素不一致,曾致重启恢复
  滚动、稳定视口、⌘↓ 末行出界等偏移(用户 2026-12-03 决定去掉;VSCode 编辑器进场同样没有缩放)。
- 菜单 / 弹层 / toast / 启动页 Spotlight 等不含编辑器的浮层不受此约束。
- 退场动画由 `PanelMount` 的 EXIT 动画实现(`PANEL_MOUNT_EXIT` / `EXIT_DURATION_MS` 定义于 `src/shell/motion/tokens.ts`,由 `PanelMount.tsx` 播放;延迟关闭见 `src/shell/dock/wrap-panel-close.ts`),不在本规范范围。

## 全局 reduced-motion

- 系统 `prefers-reduced-motion: reduce` → `<MotionConfig reducedMotion="user">` 让 transform / 布局类属性动画瞬时到位
  (面板进场本就只有透明度,行为与之前相同:淡入照常)。
- 其它属性(opacity、SVG 属性等)MotionConfig 不管,需组件自行判断(如 BackgroundBeams,见 `decor-contracts/`)。
- CSS 过渡同样需自行处理:design `Switch` 在 reduce 下轨道与滑块 `transition: none`(见 `design-system-switch/`)。

## 树展开箭头

- 搜索结果文件行、大纲节点与大纲面板标题的展开箭头折叠 / 展开时**瞬间换向**,不做旋转过渡(VSCode `tree.css`
  `.monaco-tl-twistie.collapsed::before { transform: rotate(-90deg) }` 无 transition;资源管理器 / 调试变量树同样瞬间换向)。
- Markdown 代码块语言按钮的展开箭头同样瞬间换向(Crepe 原 `.expand-icon { transition: transform 0.2s }`,由
  `src/styles/milkdown-font-override.css` 无条件 `transition: none` 覆盖)。
- 源码钉(motion-guards.spec.ts):
  - 带 `rotate-` / `-rotate-` 类或 chevron / twistie 命名的 JSX 元素不得带任何 transition(裸 `transition`、`transition-all`、
    `transition-[…]`、内联 style 均算);`src` 内不出现 `transition-transform`。
  - CSS(Continuo `src/**/*.css` 与 Crepe 主题 `style.css` 引入的全部文件)中 `transition` / `transition-property` 含
    `transform`、`all` 或简写未写属性名(= all)的规则:被 `rotate(…)` 旋转的箭头须无条件 `transition: none`;其余须在
    `@media (prefers-reduced-motion: reduce)` 中以同一选择器关闭(Continuo 自有规则任意 CSS 文件覆盖,Crepe 规则须在
    milkdown-font-override.css 覆盖)。
  - 守护自身:Crepe 主题的 `@import` 递归展开(含二级、包路径如 `@milkdown/kit/...`、`katex/...`,按 Node 模块解析,防循环);
    CSS 解析支持原生嵌套(父规则在嵌套块前后的声明都计入,嵌套选择器按 `&` / 后代展开,规则内 `@media` 沿用父选择器);
    `@keyframes` 的帧(`from` / `to` / `50%`)不当规则,无类名的选择器不进「被旋转箭头」集合。

## Crepe 其余位移 / 缩放过渡

- 减少动态效果下块手柄、拖放光标(`transition: all`,含 top / left 位移)、图片块操作区 / 缩放柄、代码块搜索面板复选框勾
  (`transform: scale` 120ms)直接到终态;常规模式保留 Crepe 原动效。e2e:markdown-editor-style.spec.ts。

## 特性集懒加载(lazy-motion.spec.tsx)

- 组件一律用轻量 `m.*`;App 根 `<LazyMotion features={…} strict>` 异步加载 `domMax`(`src/shell/motion-features.ts`,单独成 chunk)。layoutId 需要 layout 特性,故用 domMax 而非 domAnimation。
- 首屏 main-app 不再静态包含完整特性集;特性加载完成前 `m.*` 按 initial 渲染,动画晚一帧开始。
- `strict`:任何残留 `motion.*` 渲染即报错;源码钉禁止 `motion` 具名导入 / `<motion.` / framer-motion。

## 不在本主题验证

- 实际帧率、视觉滑动平滑度(浏览器/devtools 手工)。
- React 19 + Motion 的并发兼容性(风险 R4,M3 验收手动跑 100 次切 tab)。

## 可机检的契约

- `tabIndicatorLayoutId(groupId)` 返回 `tab-indicator-${groupId}`(SharedTab 唯一性的关键)。
- `TAB_INDICATOR_SPRING` 常量值固定。
- `PANEL_MOUNT_TRANSITION` 常量值固定(防止误改)。
- `PANEL_MOUNT_INITIAL / ANIMATE / EXIT` 只含 opacity;`PanelMount` 渲染后各阶段根元素无 transform(lazy-motion.spec.tsx)。
