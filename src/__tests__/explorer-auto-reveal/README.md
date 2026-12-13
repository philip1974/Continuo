# explorer-auto-reveal(资源管理器跟随活动编辑器)

对齐 VSCode `explorer.autoReveal`(默认 `true`):活动编辑器的文件变了(⌘P Quick Open、终端 ⌘+单击文件链接、编辑器 tab
切换、编辑器在 popout 子窗里也一样),资源管理器选中该文件、逐级展开父目录并滚动入视野。只改树的选中 / 焦点项,**不移动 DOM
焦点**(键盘留在编辑器 / 终端里),不弹任何通知。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Explorer/FolderTree.tsx` | 订阅 `editor.store.activeTabId`;展开父目录 + 复用「新建后定位」的 `pendingReveal`(不聚焦行) |
| `src/plugins/settings/core-setting-specs.ts` | `EXPLORER_AUTO_REVEAL`(`explorer.autoReveal`,布尔,默认开,三语) |
| `src/core-plugins/ExplorerTabPlugin.ts` | 设置页「资源管理器」里登记该项 |

## 行为(`explorer-auto-reveal.spec.tsx`)

- 活动文件在工作区内 → 父目录逐级展开(未加载的目录随之加载),文件出现后被选中(单选)、成为树焦点项(`tabindex=0`)、滚动入视野;
  DOM 焦点不动
- 例外:DOM 焦点正停在树的某一行上(如拖动移动已打开的文件、确认后焦点在松手行)→ DOM 焦点随树焦点项移到活动文件行,
  之后方向键 / F2 从它出发。树只有一个焦点状态(VSCode 列表的 DOM 焦点在列表容器上,键盘总从树焦点项出发);否则 DOM
  焦点与树焦点 / 选中分离(第 345 轮)。焦点在行内输入框(改名 / 查找)或树外时不动
- 滚动照 VSCode `explorerView.selectResource`:目标行未完整可见 → 居中(`tree.reveal(item, 0.5)`,夹在可滚范围内);
  已完整可见 → 不滚动(`isRowFullyVisible` = `List.getRelativeTop !== null`)。「在资源管理器视图中显示」同一规则
  (e2e `explorer-auto-reveal-center.spec.ts`:150 个文件,⌘P 打开 f120 / f010 → 行居中,再打开可见的 f011 → 不滚动)
- 侧栏隐藏期间不定位(VSCode `selectResource` 在 `!isBodyVisible()` 时返回):活动文件换了不选中、不滚动,再显示侧栏时按
  当前活动文件定位(`onDidChangeBodyVisibility(true)` → `selectActiveFile(true)`,未完整可见则居中);「在资源管理器视图中
  显示」请求先于侧栏显示到达 → 等显示后再定位。居中按显示后的视口高算(virtualizer 视口尺寸经 ResizeObserver 下一帧才更新,
  先按滚动容器当前布局校正)。e2e `explorer-auto-reveal-center.spec.ts`:⌘B 隐藏 → ⌘P f120 → ⌘B 显示居中;树滚回顶 → ⌘B
  隐藏 →「在资源管理器视图中显示活动文件」居中(第 210 轮 A1)
- 显式「在资源管理器视图中显示」优先于跟随活动文件(VSCode `REVEAL_IN_EXPLORER_COMMAND_ID` 在 `select(uri, 'force')` 期间临时
  `autoReveal=false`):侧栏隐藏时请求另一文件(非活动 tab 右键 / Markdown 链接到文件夹),显示侧栏触发的跟随不把目标换成活动
  文件。e2e `explorer-auto-reveal-center.spec.ts`:f120 打开 → 树滚回顶 → ⌘B 隐藏 → ⌘P f010 → 右键 f120 tab「在资源管理器视图中
  显示」→ f120 选中并居中,f010 不选中(第 211 轮 A1)。显式请求的目标已不存在(所在目录读不到 / 没有该项;如外部删除后
  「在资源管理器视图中显示活动文件」)→ 请求当场作废,不压着跟随等 3 秒超时(VSCode `select` 解析不到资源立即返回,
  `autoReveal` 随即恢复);请求未完成就作废(不存在 / 超时)且其间换过活动文件 → 补做一次跟随;因期间树内操作(点击 / 右键 /
  按键)作废 → 不补跟随,用户刚点的选中保持(VSCode 恢复 `autoReveal` 后不补跟随)。目标在 list-dir 默认排除的目录
  (`.git` / `node_modules` 等,树里不列出)下 → 无操作,不压跟随。目标存在、只是父目录加载慢 → 其间换活动文件仍以请求的
  目标为准(第 212 轮 A1;第 213 轮 A1)
- 居中后当场把 virtualizer 记下的滚动位置同步为滚动容器的 scrollTop(库经下一帧 scroll 事件才更新):否则 headless-tree
  聚焦定时器里的 scrollToItem(`align: 'auto'`)按旧位置判定行在视口外,改滚到贴下沿(上述 e2e 约 1/3 概率贴底,第 211 轮 A1)
- 切到另一文件 → 旧选中项取消、新文件选中
- 已是选中项 → 不动(保留多选)
- 等待定位期间(父目录逐级加载中)用户在树里点击 / 右键 / 按键过 → 这次定位作废,加载完成后不把选中 / 焦点项抢回去
  (新建 / 改名后的定位同一规则)
- 等待定位期间活动编辑器又换成了别的文件(含已选中、不跟随的文件)→ 这次跟随作废(VSCode 每次换活动编辑器只选当前文件);
  否则改名正在编辑的文件时点树里另一行,改名先触发的跟随在新项出现时兑现,树的焦点 / 选中被拉回改名后的项、与 DOM 焦点分离
  (第 342 轮)
- 工作区外的文件 → 树不变
- 未显示隐藏文件时,隐藏路径(`.` 开头的段)下的文件不跟随;`node_modules` / `bower_components` 下的文件不跟随
  (VSCode `explorer.autoRevealExclude` 默认值)
- 设置 `explorer.autoReveal = false` → 不展开、不改选中

## 不在本主题验证

- 「新建后定位」本身(`explorer-tree/folder-tree-create.spec.tsx`)
- 真实虚拟滚动位置(jsdom 下 virtualizer 为桩;居中位置由上面的 e2e 验证)
