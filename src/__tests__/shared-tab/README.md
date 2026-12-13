# SharedTab(Dockview tab header,带 motion shared layout)

行为契约:**渲染 Dockview panel 的 tab title + close 按钮。
active 时顶部强调条挂 motion layoutId(tabIndicatorLayoutId,按组),同组切 tab 时滑动;标题是普通 span,
不挂 layoutId(不做跨组「飞行」:dockview 换组复用同一 tab 组件与 DOM、不重挂载,共享布局动画无从触发;VSCode 也没有)。
关闭按钮 → api.close()。中键(button=1)按下后抬起 → api.close()。**

tab 卸载(关闭)或换组后延迟释放它用过的强调条 layoutId 在 motion `sharedNodes` 里的条目(无仍挂载的成员才删;见 `src/__tests__/long-session-accumulation/`)。

VSCode 参考:tab 强调条是每个 tab 自己的 `.tab-border-top-container`(`src/vs/workbench/browser/parts/editor/multiEditorTabsControl.ts`),
标签相关 CSS(`media/multieditortabscontrol.css`)无 transition / animation,拖到别的组也没有标题飞行。

## 模块

| 文件 | 职责 |
|---|---|
| `src/shell/motion/SharedTab.tsx` | UI |
| `src/shell/motion/tokens.ts` | layoutId / spring(已知常量) |
| `src/shell/motion/shared-layout-release.ts` | 卸载后清理 motion 共享布局条目 |

## 关键行为

### title / active 同步

- 订阅 api.onDidTitleChange → 更新 title
- tab 悬停提示(`title`)= 完整标题:窄组里标题被截断时可看全(VSCode tab 悬停提示 = 编辑器标题),随改名更新
- 订阅 api.onDidActiveChange → 更新 active(全局活动组的活动面板:顶部强调条、关闭按钮常显)
- 订阅 api.onDidVisibilityChange → 更新「本组正显示」:`aria-selected` 与 roving `tabIndex` 按它 —— 每个组正显示的 tab
  都 `aria-selected=true`、`tabIndex=0`(非活动组同样;VSCode 每个编辑器组的活动 tab 都选中、在 Tab 顺序里),组内被遮住的
  tab `aria-selected=false`、`tabIndex=-1`。强调条仍只在全局活动 tab 上(读屏 / Tab 顺序不再把非活动组的 tab 当未选中)

### close 按钮

- 点击 → preventDefault + stopPropagation + api.close()

### 中键

- pointerdown button=1 → 标记
- 同 element pointerup button=1 → api.close() + 重置标记
- pointerleave → 重置标记(滑出 tab 不触发)
- 中键按下(pointerdown / mousedown)preventDefault(VSCode `multiEditorTabsControl.ts` 同):焦点不移到被按的 tab 上、不起
  中键自动滚动。否则中键关闭**别的组**的 tab 时焦点先跳进那个组,关闭后交给那组的活动面板(键入写进别的文件)/ 随组移除掉到
  body;不拦时焦点留在原处(原组的编辑器 / 终端)。左键不拦(拖拽 / 激活照常)。
- macOS ⌃ + 左键 = 右键(弹 tab 菜单):按下(pointerdown)在 tab 自身的原生监听里 preventDefault —— dockview 在外层
  `.dv-tab` / tab 栏的原生 pointerdown 里按 `button === 0` 激活面板 / 组(只认 defaultPrevented,早于 React 在根上的委托),
  取消后不激活该 tab、不移焦;contextmenu 照常派发、照常开菜单(VSCode `multiEditorTabsControl.ts`
  `button !== 0 || (isMacintosh && e.ctrlKey)` 直接返回)。其它平台 ⌃ + 左键照常激活。
- Shift + 左键与普通单击相同(只激活,不弹成浮动组):由 DockShell 关掉 dockview 浮动组实现,见 `../dock-no-floating-groups/`。

### 键盘关闭

- tab 聚焦时 Delete → api.close()(关闭按钮不可聚焦,这是键盘等价入口)
- tab 内无可聚焦子元素(axe nested-interactive:tab 的子元素是 presentational):关闭 / 退出缩放是不可聚焦的
  `span[role=button]`(套 `wm-icon-button` 样式),只作鼠标点击目标
- Backspace **不**关闭:焦点停在 tab 上时用户常以为还在终端 / 编辑器里打字,退格即关 tab(终端 = 杀 PTY)。
  VSCode 的 tab 上同样没有退格关闭

### 鼠标点击后焦点回到面板内容(VSCode:点编辑器 tab 即聚焦该编辑器)

- 鼠标 click(detail≥1,左键)→ 终端面板调注册的 focus 句柄(xterm);其它面板聚焦内容里第一个可编辑元素
  (contenteditable / textarea / input),没有则第一个可 Tab 控件
- 键盘合成的 click(detail=0)不移走焦点(保持 tablist 键盘模型)
- 关闭 / 退出缩放按钮的 click 不触发(已 stopPropagation)
- 两个图标按钮有与 aria-label 相同的 title 悬停提示
- tab(role=tab)名称只是标题:`aria-labelledby` 指向标题 span(active 的 motion span / inactive span 同一 id),
  不按内容把关闭 / 退出最大化按钮的名称拼进来(修复前读屏念「编辑器 关闭 编辑器」;对齐 VSCode tab)
- 保存冲突差异 tab(id `conflict-diff:<tabId>`)比较的文档有未保存修改 → ●(`.wm-tab-nav-item__dirty-dot`,同编辑器 tab:
  画在关闭按钮里,未悬停只见 ●、悬停换 ✕,见 dockview.css;关闭按钮常显),tab 经 `aria-describedby` 报「未保存的更改」;
  保存后消失。其它 dock 面板没有(VSCode DiffEditorInput.isDirty 取修改侧;BDD 契约见 `editor-save-conflict-compare/` 契约 8)

### 动画 layoutId

- active=true → 顶部强调条(m.span)挂 `tabIndicatorLayoutId(所在组)`
- active=false → 不挂强调条
- 标题始终是普通 span,不进 motion 共享布局表
- 订阅 api.onDidGroupChange → 所在组 id 更新:面板挪到别的组(dockview 复用本组件,不重挂载)后强调条按 key 重挂载、
  登记到新组的 layoutId;修复前一直用旧组的 layoutId,回原组点剩下的 tab 时强调条从别的组飞过来,新组里第一次切 tab 不滑动
