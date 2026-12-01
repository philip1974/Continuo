# ResultMessage(带严重度的操作结果:静态显示 + 常驻播报区播报)

行为契约:**异步操作结果在界面上静态显示,并按严重度经常驻播报区播报:失败 assertive,成功 polite;无消息不渲染、不播报。**

设置 → 插件(安装 / 卸载 / 生命周期操作)、插件市场 Git URL 安装段、商店卡片安装 / 更新三处共用(A42-A44 族,
此前各写一份)。

- 播报走 `src/lib/announce.ts`(VSCode `aria.alert` / `aria.status` 同款常驻、视觉隐藏的播报区,见 `live-announcer`),写进消息所在
  文档(popout 子窗同);消息元素本身不带 `role` / `aria-live`。第一百三十五轮:此前消息元素自身是 live region,重挂的历史消息不带
  role,挂载期间换成新消息时同一次提交里加上 role=status 并换文字 —— live region 与内容同时出现,多数读屏不播报
  (MDN Live regions)。现在播报区在内容变化前就已存在。
- 消息存在会话级 store(`install-ops-store`),切页再回来以同一消息对象重挂:**已展示过的只静态显示,不再重复播报**;
  同一挂载期内重渲染不重复播报;挂载期间换成的新消息(新对象,哪怕文本相同)照常按严重度播报。

## 接线守卫

PluginsTabContent、MarketplaceTab 渲染 `<ResultMessage`,且不再内联 `isError ? 'alert' : 'status'`。
