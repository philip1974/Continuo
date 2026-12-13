# dock-plugin-panel-placeholder — 未注册面板类型显示占位,布局不丢

## 背景 / 缺陷

插件面板写进持久化 layout 时 `contentComponent` 就是插件注册的面板 type。启动时布局在
`main-app.ts` 最早预取、DockShell `onReady` 即 `fromJSON`;第三方插件则 fire-and-forget 初始化
(列目录 → 读启用 → 授权 → import → onload → `panels.register`),远慢于布局恢复。

旧实现的 components map 只含当时已注册的类型 → dockview 取 `components[name]` 得 `undefined`
→ `fromJSON` 内构造面板抛错、**先清空全部面板再抛** → DockShell 当作恢复失败,toast + 默认布局,
随后防抖写盘 / 关窗 flush 用默认布局**覆盖磁盘**。编辑器分栏、浮动组全丢。已卸载 / 禁用插件
留下的面板同样触发。

## 行为契约

- `createPanelComponents` 对**任意** name 都返回组件(同一 name 多次取到同一组件)。
- 组件渲染时按 type 从 live 注册表查找:
  - 已注册 → 渲染该 type 当前的 factory(第三方仍只拿最小 props,见 `plugin-panel-props/`);
  - 未注册 → 显示占位文案 `dock.panel.plugin_unavailable`(「插件面板未加载…可关闭此面板」)。
- 注册表变化即重渲染:插件晚到注册 → 占位自动换成真实内容;插件注销 → 回到占位。
- 因此布局含未注册插件面板时 `fromJSON` 不抛、其它面板保留,`toJSON` 仍带着该插件面板
  (不会被默认布局覆盖写盘)。

- factory 可直接是用了 hooks 的组件:渲染进按 spec 稳定 key 的子组件,占位 ↔ 真实内容(及插件 reload 换新 spec)切换时
  整体重挂,不抛 "Rendered more / fewer hooks"。

## 禁用 / 卸载后的插件面板(对齐 VSCode:卸载扩展后其贡献视图移除)

`plugin-panel-disabled-uninstalled.spec.tsx`。面板宿主记住该 type 最近一次由哪个第三方插件注册(scoped app 所有者
`plugin:<id>`),注册消失后据 PluginManager 实时列表区分:
- 插件**已卸载**(不在列表)→ 关闭该 type 的面板(含 popout 子窗里的:popout 面板同由主窗 React 渲染);
- 插件**已禁用** → 占位改为明确的「插件「X」已禁用,启用后此面板恢复显示」+「启用」按钮(调 manager.enable,三语);
- 其余(插件晚到注册 / 尚在启动 / 失败 / 从未见过所有者)→ 原通用占位。
- 「已禁用」占位按「启用」(键盘 / 鼠标一致):启用完成、恢复的内容提交到 DOM 后焦点交给面板内容(`focusPanelContent`,同错误块
  「禁用插件」/「重载」),不随被替换掉的按钮掉到 body;焦点已被移到别处则不抢(启用进行中用户把焦点移到面板外的输入框 →
  启用完成后焦点仍留在该输入框)。

## 面板焦点(`plugin-panel-focus.spec.tsx`;e2e `plugin-panel-focus.spec.ts`)

- 第三方插件面板(含错误块)与占位外包一层面板焦点根,同内置面板(Output)根:`tabIndex=-1` + `data-panel-focus-root`、
  `role=region`、可访问名称 = 面板标题(tab 上的标题,随 setTitle / 切换语言更新),键盘聚焦时显示同样的焦点环。
- 内容里没有可聚焦控件(静态文字面板 / 未加载占位)时 F6 / 点 tab / 打开面板落到面板根,不跳过 dock(keyboard-focus-parity 第 6 条);
  有控件时仍优先落到第一个控件。
- 插件热重载(注销 → 占位 → 新 spec 整体重挂内容)时焦点若在面板里、随被卸载的元素丢失:占位期间交给面板内容(`focusPanelContent`,
  通常落到面板根),新内容挂上后再交给面板内容(第一个控件 / 面板根),不掉到 body;不恢复到面板内的具体元素。焦点已被移到面板外
  则不抢(e2e `plugin-hot-reload-focus.spec.ts`)。
