# 预览编辑器(preview editor)

对齐 VSCode `workbench.editor.enablePreview`(默认开):从资源管理器 / 搜索结果单击打开的文件以**预览**方式打开 ——
tab 标题斜体;以预览方式再打开别的文件时**替换**它,不新增 tab(预览是活动 tab 时原位,否则新预览按新 tab 放到末尾)。编辑、保存、双击等操作后转为**常驻**(pinned)。

## 参考:VSCode 的做法

- `EditorGroupModel` 每组至多一个 `preview` 编辑器;`openEditor` 以非 pinned 打开新编辑器而组里已有预览编辑器 →
  `replaceEditor`:关掉旧预览(`EditorCloseContext.REPLACE`,不进「重新打开已关闭的编辑器」列表),新编辑器放在按打开位置算出的插入点(活动 tab 右侧,替换前减去旧预览:预览就是活动 tab 时即原位)。
  已打开的编辑器以 `pinned: true` 再打开 → `pin`;以非 pinned 再打开不会取消常驻。
- `editorGroupView.doOpenEditor`:`pinned = sticky || !enablePreview || editor.isDirty() || options.pinned ?? (有 index)`。
- 预览编辑器变脏 → `onDidChangeEditorDirty` 里 `pinEditor`(「Always show dirty editors pinned」)。
- `multiEditorTabsControl`:非 pinned 的 tab 标题 `italic`;双击预览 tab → `pinEditor`(双击常驻 tab 是切换组大小,见 `src/__tests__/dock-group-sizes/`)。
- 跨组移动 / 复制(拆分)的编辑器一律 `pinned: true`;组内移动到别的位置也会 pin。
- `workbench.action.keepEditor`(默认键 ⌘K Enter)把活动编辑器转常驻;关闭 `enablePreview` 时现有预览编辑器全部 pin。
- 资源管理器 / 搜索结果:列表单击 → 非 pinned(预览);双击 / Enter → pinned。`enablePreviewFromQuickOpen`、
  `enablePreviewFromCodeNavigation` 默认 `false`:⌘P、跳转定义打开的是常驻编辑器。
- 「重新打开已关闭的编辑器」以 `pinned: true` 打开;后退 / 前进不指定 pinned(按上面的默认规则)。
- 读屏:VSCode 的 `computeEditorAriaLabel` 给预览编辑器的 tab 名称加「{0}, preview」后缀;Continuo 同。

## 行为

1. 设置 `workbench.editor.enablePreview`(编辑器设置页「标签页」组,默认开,三语文案)。
2. **以预览方式打开**:资源管理器单击文件(双击、Enter 不算)、搜索结果的匹配行单击、搜索结果 F4 / ⇧F4(VSCode
   `searchView.selectNextMatch` / `selectPreviousMatch` 以 pinned=false 选中)。设置开时,目标编辑器组:
   - 组里没有预览 tab → 新 tab 成为预览 tab(追加在末尾,同常驻打开);
   - 组里有别的预览 tab → 替换它:它是活动 tab 且未指定位置时新 tab 占它的位置,否则关掉它、新 tab 按新 tab 放(末尾 / 指定位置);被替换的文档不在别的组就关闭(干净,不确认,不进 ⇧⌘T 栈);
   - 文件已在组里打开 → 只切换,常驻 / 预览状态不变。
   每个编辑器组至多一个预览 tab。读盘期间已被更晚的用户选择超越(读盘慢时连点 A、B;或切到别的 tab)→ 这次预览打开放弃
   (VSCode 连点两个文件只剩后一个预览 tab);常驻打开被超越时照旧只在后台加入。
3. **常驻打开**:资源管理器双击 / Enter、新建文件、⌘P(含 `文件:行`)、搜索结果双击 / Enter —— 新 tab 常驻;文件已是预览 tab → 转常驻。
   其它打开方式(后退 / 前进、⇧⌘T、链接、终端链接、插件 `editor.openFile`、会话恢复):新 tab 常驻,已开着的不变。
4. **转为常驻**:内容变脏(编辑)、保存(各组)、双击预览 tab、预览 tab 右键「保持打开」(VSCode `EditorTitleContext` `3_preview`
   组 `keepEditor`「Keep Open」,在 `2_files`「在 Finder 中显示 / 在资源管理器视图中显示」之后、同组「固定」之前,其后是拆分(svg 的「重新打开」属 `1_open`,在「在 Finder 中显示」之前;「查找文件引用」无组,在菜单最后);常驻 tab 不显示该项 —— VSCode 是置灰;⌘K Enter 为和弦,不显示键位)、「保留编辑器」命令(`workbench.action.keepEditor`,三语标题,
   无默认键,只进命令面板;作用于触发窗口的编辑器组的活动 tab)、资源管理器双击 / Enter、⌘P 打开该文件、
   组内移动到别的位置(左移 / 右移编辑器命令、把已打开的文件拖到本组 tab 栏的别的位置;位置没变不转;VSCode `doMoveEditorInsideGroup` 移动后 `pin`)。
   tab 右键「关闭其他」→ 被右键(留下)的 tab 转常驻;「关闭右侧」→ 本组的活动 tab 转常驻;命令「关闭组中的其他编辑器」/
   「关闭右侧编辑器」同理作用于活动 tab(VSCode `editorCommands` 的 `closeOtherEditors` / `closeEditorsToTheRight` 关闭前
   `pinEditor`;未保存确认框取消也不回退)。「关闭已保存」「全部关闭」不转(VSCode 同)。
   在预览 tab 里滚动、移动光标不算(VSCode 同)。脏 tab 一定常驻,所以替换不会丢改动(替换前先回写编辑器里未上抛的输入)。
5. **显示**:预览 tab 的标题斜体(`italic`,颜色 token 不变),同名文件的区分描述(弱化的父目录片段)也斜体(VSCode
   `.monaco-icon-label.italic` 名称与描述都斜体);tab 的可访问名称追加「，预览」(en `, preview` / ko `, 미리보기`;
   VSCode `computeEditorAriaLabel`),转常驻后去掉。常驻 tab 的名称不变。悬停提示在路径后附「（预览）」(en ` (preview)` /
   ko ` (미리보기)`;VSCode `editorTabsControl.getHoverTitle` 非固定编辑器 `title + ' (preview)'`),位于 git 状态段「 · 已修改」
   之前,转常驻后去掉(VSCode 悬停里的「配置预览模式」齿轮链接未做)。读屏只播报一次「预览」:tab 的可访问描述是不带
   「（预览）」的悬停文本(路径[ · git 状态];`aria-description`,不取 title —— VSCode tab 悬停是自定义 hover,不进描述),
   常驻 / 固定 tab 的描述与悬停一致;未保存 tab 的描述仍是「未保存」(`aria-describedby` 优先)。无标题 tab 没有路径(悬停
   就是名称),描述为空(`aria-description=""`,Chromium 不再回退到 title;此前标题读两遍;VSCode 无标题 tab 无描述,第 193 轮)。
6. Markdown(编辑 / 源码 / 预览模式)、图片预览 tab 同样适用。
7. **编辑器组**:预览状态按组记录。拆分(⌘\ / tab 右键拆分)出来的副本在新组里常驻(VSCode 复制编辑器 pinned),源组不变;
   关闭组时移到相邻组的 tab 常驻;文档改名 / 移动后预览与否不变(VSCode `editorService.handleMovedFile` 的
   `pinned: group.isPinned(editor)`;顶掉目标上的 tab 时见 `explorer-move-over-unsaved` 规则 6)。
8. **导航历史**:被替换掉的预览文件的后退 / 前进条目保留(VSCode 同:历史按资源记录),后退到它时按常驻重新打开并定位;
   视图状态(光标 / 滚动)与关闭 tab 一样丢弃(由导航条目里的光标定位)。
9. **持久化**:会话快照记预览 tab —— 单组 `editor.previewPath`,多组各组 `previewPath`(插件打开的 tab 不记),窗口段与
   按文件夹快照同一 schema;重启 / 切回文件夹后预览 tab 仍是预览。旧数据无该字段 → 全部常驻。
10. **设置关闭**:之后所有打开方式都常驻(与此前行为一致);已有的预览 tab 立即全部转常驻。

## 与 VSCode 的差异

- 后退 / 前进重新打开未开着的文件时常驻(VSCode 不指定 pinned,按默认规则是预览)。
- 编辑器 tab 不支持拖动排序 / 拖到别的组,「拖动 tab 转常驻」无对应入口;跨组移动只有关闭组时的移入,按常驻处理。

## 可执行规范

- `editor-preview-store.spec.ts`:store 语义(替换 / 转常驻 / 组 / 规范化)
- `editor-preview-open.spec.ts`:openFileByPath 的打开方式(预览 / 常驻 / 缺省、双击竞态)、设置开关、保留编辑器命令、保存即常驻
- `editor-preview-entry-points.spec.tsx`:资源管理器单击 / 双击 / Enter、搜索结果单击与其它方式的打开选项
- `editor-preview-navigation.spec.ts`:被替换的预览文件后退 / 前进、⇧⌘T 重新打开常驻
- `editor-preview-header.spec.tsx`:斜体标题、双击 tab 转常驻、可访问名称不变、预览 tab 右键「保持打开」、「关闭其他 / 关闭右侧」
  (右键与命令)转常驻
- `editor-preview-persist.spec.ts`:会话快照写出 / 恢复、旧数据
- `editor-preview-setting-off-during-read.spec.ts`(边界审计第 292 轮):以预览方式打开、读盘期间关闭 `workbench.editor.enablePreview`
  → 读完按此刻的设置以常驻打开(VSCode 打开请求时即加入组,关设置时全部转常驻),不留下设置关闭后的预览 tab。
