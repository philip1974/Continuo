# 资源管理器树内查找(explorer-tree-find)

行为契约:**文件树获焦时按 ⌥⌘F(Windows / Linux Ctrl+Alt+F)在树顶打开查找条,在显示中的行(已展开目录的子孙)里按
名字模糊查找;「高亮」模式标出命中字符,「筛选」模式只留命中项及其祖先目录。**

对齐 VSCode 树的查找(`src/vs/base/browser/ui/tree/abstractTree.ts` 的 `FindController` / `FindFilter`,`list.find`
`listCommands.ts`:`CtrlCmd+Alt+F`;`workbench.list.defaultFindMode` 默认 highlight)。VSCode 的 `workbench.list.typeNavigationMode`
默认 `automatic`:在树里直接键入仍是前缀跳转(本仓库 `explorer-tree` 主题的键入跳转保持不变),查找条只由 ⌥⌘F 打开。

## 行为

- 打开:树里按 ⌥⌘F → 树顶出现查找条,输入框获焦;读屏名称「键入以搜索」(筛选模式「键入以筛选」)。已打开时再按 → 输入框
  获焦并全选。关闭后再打开,上次的查找词预填并全选(VSCode previousPattern)。
- 匹配:输入停顿约 100ms 后匹配(大树防抖);名字模糊匹配(查询字符按序出现,不分大小写;'İ' 小写按单个 'i',下标按原名;名字与查询按 NFC 比，macOS 的 NFD 名字(`cafe\u0301`、拆开的韩文)照样命中，高亮组成命中字的全部原码元),命中字符高亮(`text-list-highlight`,
  含高对比主题)。只查显示中的行 —— 折叠 / 未加载的目录不查(VSCode 资源管理器另接工作区文件搜索,这里交给 ⌘P)。
- 键入后树焦点移到当前项或其后第一个命中项(首尾相接)并滚动入视野,DOM 焦点留在查找框;不改选中。
- 命中数:查找条内 `role=status` 显示并播报「N 个结果」/「无结果」。
- 「筛选」开关(aria-pressed):隐藏不命中的行,命中项的祖先目录保留;无命中时树为空、查找条仍在(不显示「文件夹为空」)。
  筛选时每行读屏的「第几项,共几项」(`aria-posinset` / `aria-setsize`)按同父的显示中兄弟计算(VSCode `abstractTree.ts`
  TreeNodeListAccessibilityProvider `getSetSize` / `getPosInSet`:`visibleChildrenCount` / `visibleChildIndex + 1`),`aria-level` 不变;
  高亮模式与关闭查找后仍按父目录全部子项。
- 移动:查找框里 ↑ / ↓ 移到上一个 / 下一个命中项(树焦点 + 选中,DOM 焦点留在框里);树里命中 > 1 时 ↑ / ↓ / Home / End
  (含 ⇧↑ / ⇧↓ 扩选)与 PageUp / PageDown 只落在命中项上(VSCode shouldAllowFocus / focusNextPage 的 focusNavigationFilter),
  到头不动;筛选模式下也就不落到保留的祖先目录。
- 筛选模式下不论命中数,键盘导航与扩选只在显示中的行间进行(VSCode FindFilter 把被筛掉的节点移出列表):↑ / ↓ / Home / End /
  PageUp / PageDown / ←(到父目录,祖先总是显示)不落到被筛掉的行;→ 在已展开目录上只在第一个子项显示时移过去(VSCode list.expand);
  这些移动后 Shift+单击的锚点同样设到新焦点(VSCode navigate `setAnchor`,同普通模式;`folder-tree-find.spec.tsx`);
  ⇧↑ / ⇧↓ 按 VSCode expandMultiSelection(与普通模式同一实现:原焦点未选中 → 以它为起点开新选区 [原焦点, 新焦点];新焦点已选中 →
  取消原焦点的选中;否则加选新焦点)。被筛掉的行不得进入选中:
  Shift+单击的范围选(库按含被筛掉行的 `tree.getItems()` 取范围)新加入的不显示项随即剔除;开始筛选前已选中的保留
  (键盘 / 右键动作本就只作用于显示中的选中项)。
- **右键菜单与拖动同样只作用于显示中的选中项**(`hidden-selection-targets.spec.tsx`):被筛掉的、或在折叠目录下看不见的已选项，
  右键复制 / 剪切 / 复制路径 / 移到废纸篓与拖动 / 拖出都不带上(同键盘 `focusedActionTargets`;此前右键与拖动用完整选中集，
  看不见的文件被一起删除 / 移动)。
- Enter(查找框):焦点所在的命中项是文件 → 打开并把焦点交给编辑器(同树里 Enter);是文件夹 → 焦点交给树。树里 Enter 照旧。
- Esc(查找框或树里):关闭查找,高亮 / 筛选清除,DOM 焦点回树的焦点项(停在最后落到的命中项上)。
- 筛选会话结束(关闭查找或切回高亮)时恢复开始筛选时的展开状态;焦点项的祖先保持展开。

## 规范

- `tree-find.spec.ts`:`computeTreeFind`(模糊命中与下标、筛选保留祖先、空查询)、`nextMatchIndex`、`visibleTreePositions`
- `folder-tree-find.spec.tsx`:FolderTree 里打开 / 高亮 / 命中数 / 筛选(含筛选前后的 setsize / posinset)/ ↑↓ / Enter / Esc / 展开状态恢复 / 预填
- e2e:`tests/e2e/explorer-tree-find.spec.ts`(真实 Electron:⌥⌘F 高亮、筛选、Esc;筛选后的 setsize / posinset)
