# EditorHeader(单行 Header,tabs + mode 切换)

行为契约(VSCode 对齐):

* **0 tab 不渲染;tabs≥1 统一走 TabNav** — 单 tab 也是 tab,不撑满整行,右侧 panel 留空。
* **mode SegmentedControl 仅 autoSaveEnabled 时显示。**
* **不显文字「保存」按钮** — dirty 由 TabNavItem 自带的 ● 指示,保存走 ⌘S
  (EditorPanel keydown 已挂)。手动保存模式 = "不自动保存",不附带 toolbar 按钮。
* **插件贡献的 EditorAction** 通过 EditorActionRegistry 渲染右侧,有 icon 用
  IconButton,否则 ghost Button。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/EditorHeader.tsx` | UI |
| `src/panels/Editor/tab-label-description.ts` | 同名 tab 的区分描述(纯函数;`shorten` 移植自 VSCode `labels.ts`,`tab-label-description.spec.ts`) |
| `src/plugins/registries/EditorActionRegistry.ts` | actions 注册 + filterVisible |

## 关键行为

### tab 数量

- tabs.length=0 → return null
- tabs.length≥1 → 统一 TabNav,所有 tab 同款 TabNavItem(VSCode 对齐:
  单 tab 不撑满整行,按内容宽收紧)

### autoSave 切换

- autoSaveEnabled=true → 显示 mode SegmentedControl(Edit/Source/Preview)
- autoSaveEnabled=false → 不显 SegmentedControl
- 不论 autoSaveEnabled 真假、dirty 真假,都不显文字「保存」按钮(VSCode 对齐)

### tab 操作

- 点 TabNavItem → switchTab(id)
- 点 TabNavItem 自带 close 叉 → onCloseRequest(tab)

### 插件 EditorAction

- 订阅 coApp.editorActions;dispatch 时按 ctx 过滤
- 有 icon → IconButton,无 icon → ghost Button
- 点击调 spec.fn()

### 点 tab 后焦点回到编辑区

- 鼠标点击 tab(含已激活 tab)→ 切换后下一帧把焦点交给编辑面板里 tab 行之外的首个落点(CodeMirror /
  ProseMirror 的 contenteditable、输入框、只读图片 / Markdown 预览区 `data-editor-focus-target`;只取可见的 —— Markdown
  预览里 Crepe 链接浮层(display:none)的输入框排在预览区之前,不算;落点查找 `findContentFocusTarget` 与 dock 面板聚焦共用
  `src/lib/content-focus-target.ts`)—— VSCode:点编辑器 tab 即聚焦该编辑器,可直接继续输入;否则焦点停在
  tab 上,接着打字的按键落在 tab(与 dock tab SharedTab 同规则)
- 主键按下 tab 栏**空白处**(tab 之后 / 之间,同双击新建的判定 `isTabBarBlankTarget`)→ 同样下一帧把焦点交给本组编辑区(VSCode
  `editorGroupView.ts` handleTitleClickOrTouch:标题区主键 mousedown 后 `group.focus()`);右键、mac ⌃ 单击、tab 与操作按钮除外。
  此前焦点停在组面板根,接着打的字丢失(第 332 轮 B1;e2e 见 `tests/e2e/editor-tab-management.spec.ts`)
- 键盘激活(Enter / Space 合成 click,detail=0)焦点留在 tab(tablist 键盘模型);经 design `TabNavItem.onMouseSelect` 接线
- 找不到落点(编辑器仍在加载)→ 焦点留在 tab;焦点已丢到 body(面板内容被 dock 激活重挂)时回到活动
  tab;焦点已被移到面板外 → 不抢 —— 无害,tab 上只有 Delete 会关闭

### 同名文件 tab 区分(VSCode labelFormat=default)

- basename 重复的 tab 在文件名后用 `text-fg-dim`(对 tab 底色 surface / surface-container-high 均 ≥ 4.5)显示描述;不重名的
  不显示。同 VSCode `multiEditorTabsControl.shortenTabLabels`:描述 = 父目录相对工作区根的路径(根目录下的文件为空串,工作区外 /
  无工作区为完整父目录),去重后经 `labels.ts shorten()` 缩成能互相区分的最短片段,省略部分用 `…`:`a` / `b`;`x/a` 对 `y/a` →
  `x/…` / `y/…`;`src/a` 对 `src/b` → `…/a` / `…/b`;根目录下的文件 `./`;描述全相同(同一路径重复)不显示;Windows 路径用 `\`
- 刻意差异:工作区外的路径不把主目录写成 `~`(VSCode tildify);只有单根工作区,不做多根的「根名 • 路径」与 LONG 描述回退
- 读屏名称同预览 / 固定 tab 由 `editorTabAriaLabel` 拼出:文件名、「(已删除)」、描述之间以空格分隔(`index.ts a`),不按标签内容
  相邻 span 粘成一词

### tab 宽度(VSCode `workbench.editor.tabSizing` 默认 `fit`)

- 每个 tab 至少 120px,内容更长时按内容完整显示(`min-width: fit-content`,不收缩、无上限):长文件名与同名区分后缀不截断,
  放不下时整个 tab 栏横向滚动(见下)。`tests/e2e/editor-tab-actions.spec.ts`

### tab 动作(关闭 / 未保存;VSCode `multieditortabscontrol.css`)

- 未保存 tab 的 ● 与 ✕ 是同一个控件:关闭按钮未悬停时画 ●,鼠标移到关闭按钮上换 ✕(悬停 tab 其它位置仍是 ●);固定 tab
  显示图钉 + ●(VSCode 为一个 pinned-dirty 图标)
- 关闭按钮常显只给活动编辑器组的活动 tab(及未保存 tab);非活动编辑器组的活动 / 未保存 tab、悬停的 tab 显示为 0.5 不透明;
  其它 tab 悬停才显示;tab 有键盘焦点时显示(键盘用 Delete / ⌘W 关闭)。高对比度下各组都不变暗。「活动编辑器组」按窗口判定
  (主窗与各 popout 子窗各有自己的活动组,见 `editor-groups/` README「每窗口活动组」;e2e `popout-editor-group-unfocused.spec.ts`)。
  `tests/e2e/editor-tab-actions.spec.ts`

### tab 栏溢出

- tab 栏横向滚动(`overflow-x-auto`,不显示滚动条;竖向滚轮也横向滚动,VSCode 同款)
- 两侧 `from-canvas` 渐隐遮罩(`aria-hidden`):只在该方向确有被遮住的 tab 时显示(按 scrollLeft / clientWidth /
  scrollWidth,滚动与尺寸变化时更新)
- 激活 tab 总在可见区(VSCode revealActiveTab):激活 tab 变化(切换 / 新开 / 关闭后落到别的 tab)、tab 栏尺寸变化
  (窗口 / 面板缩小)以及 tab 宽度在提交之外变化(git 装饰字母随外部修改出现 / 消失、界面语言切换后文案变宽 —— tab 栏
  自身尺寸不变、只有内容宽变)时(ResizeObserver 同时观察 tab 栏与每个 tab,tab 增删时换观察集合;渐隐同此更新;VSCode
  标签重绘后 layout → doLayoutTabsNonWrapping 按 scrollWidth 变化滚入。`tests/e2e/editor-tab-overflow-width-change.spec.ts`),
  按 tab 与 tab 栏的可视矩形直接设 tab 栏 `scrollLeft` —— 在左侧外左缘贴齐、在右侧外右缘贴齐、已可见不动;两侧各让出渐隐遮罩宽度
  (24px,滚动量夹在 [0, 最大] 内,到头时该侧遮罩本就不显示),滚入后关闭按钮不被遮罩盖住,落在遮罩下的 tab 也算不可见
  (VSCode 无侧边渐隐,贴边对齐;`tests/e2e/editor-many-tabs-active-visible.spec.ts`)。不用 `scrollIntoView`(会连带滚动 dock 等外层容器,且尺寸变化后不再校正)
- tab 顺序不变也强制滚入的时机(VSCode multiEditorTabsControl 均 `layout(..., { forceRevealActiveTab: true })`):
  - 固定 / 取消固定(右键「固定」、点图钉;`doHandleStickyEditorChange`)
  - 打开编辑器请求,含再次打开已活动的文件(资源管理器单击 / 双击、快速打开选中当前文件;`handleOpenedEditors`)——
    按 `editorFocusPulse`:递增时本组是全局活动组(打开落在本组)才滚;会话恢复(`requestFocus: false`)不计。svg「以文本重新打开」/
    回到预览(tab 不变、换编辑器)同此
  - 编辑器组激活 / 失活(点另一组;`setActive`)—— 按窗口口径(同 tab 栏 unfocused 样式,`editor-groups/` README「每窗口活动组」):
    有 popout 子窗时,全局活动组在主窗组与子窗组间切换不让各窗自己的活动组滚动(VSCode 每窗口 EditorPart 各自 `_activeGroup`)
  - `tests/e2e/editor-tab-force-reveal.spec.ts`
- 刻意差异:在非活动组的 tab 上按下指针时焦点进组、先激活组(VSCode 标题区焦点不激活组,tab mousedown 直接打开该编辑器)。
  这次激活不滚入(否则 tab 栏在指针下滚走,click 落到别处、被点的 tab 选不中);随后选中被点的 tab 照常滚入(它本就可见)。
  × / 图钉不取焦点,不在此列;松开 / 取消(拖走)时未被激活消耗的跳过撤销。触摸点按(VSCode tab `TouchEventType.Tap` 直接
  openEditor)的兼容 mousedown(焦点激活组)与 click 排在 pointerup 之后:撑到 click 再撤销(没有 click,如长按,兜底超时撤销);
  触摸横滑 tab 栏(pointercancel)立即撤销,之后的组激活照常滚入(`tests/e2e/editor-tab-force-reveal.spec.ts` 触摸用例)
- 不滚入的时机(用户把 tab 栏滚开后不被拉回;VSCode multiEditorTabsControl):
  - 点 tab 的 × / 中键关闭(`source = pointer`):跳过紧接着的一次滚入时机后复位(VSCode tab 关闭按钮 `onWillRun` / `AUXCLICK` 先
    `blockRevealActiveTabOnce`,连续点关时不每关一个就跳回活动 tab)。关闭非活动脏 tab 时先切到它再问(见 `editor-dirty-close/`),
    这次切换消耗该次跳过(同 VSCode:询问前 doOpenEditor 的 layout 消耗 block),确认关闭后照常滚入接替的 tab。Delete 键、右键「关闭」、⌘W 不跳过
  - 脏标记翻转(含首个字符变脏):强制滚入只随激活 tab 与 tab 集合 / 顺序变化,脏状态等只重绘的 chrome 变化不触发(VSCode
    `updateEditorDirty` 只重绘、不 layout)
  - ResizeObserver 回调只在 tab 栏可视宽 / 内容宽确实变了时滚入;开始观察时的初次回调(tab 增删后重建观察集合)不算(VSCode
    doLayoutTabsNonWrapping:尺寸未变且非强制不滚入)
  - 已知:点脏的活动 tab 的 × 后在确认框取消,跳过标记留到下一次滚入时机(VSCode block 同样留到下一次 layout)
  - `tests/e2e/editor-tab-close-no-reveal.spec.ts`
- 标签栏隐藏(`workbench.editor.showTabs` = none)再显示:tab 栏是新挂的 DOM、tab 列表没变 —— 滚入与渐隐绑在实际挂载的
  tab 栏元素上(外层容器以回调 ref 存进 state 作 effect 依赖,同 `useRovingTabStops`):重新挂上即滚入激活 tab(含隐藏期间
  ⌃Tab / 快速打开切过去的)、渐隐按新 tab 栏的滚动与尺寸更新(VSCode 重建标签控件后 layout 滚入)
- popout 子窗:编辑器组弹出 / 收回只移动 DOM、不重挂。尺寸观察用 tab 栏所在窗口的 ResizeObserver,面板所在窗口
  (`hostWindow`,`usePanelHostWindow` 随面板 `onDidLocationChange` 更新)变化后重建观察与滚动监听 —— 主窗的观察者观察子窗里的
  元素要等主窗下一次渲染才派发,主窗空闲时子窗 tab 变宽不滚入、渐隐不更新(e2e `editor-tab-overflow-width-change.spec.ts`)
