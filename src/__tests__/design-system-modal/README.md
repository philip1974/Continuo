# design Modal — focus trap / overlay / escape / tab cycle

行为契约:**`<Modal visible onClose={fn}>` 在 visible=true 时挂载,聚焦内部第一个 focusable;
visible=false 不渲染;Esc 调 onClose;Tab 在最后一个 focusable 上循环到第一个,
Shift+Tab 在第一个上循环到最后一个;overlay click 调 onClose;关闭后焦点返还触发前元素。**

键盘(Esc / Tab)与焦点(触发前元素、陷阱内当前焦点)都按 **Modal 内容所在文档**处理,面板弹出到 popout 子窗时
同样生效(见 `popout-panel-keyboard`);打开期间内容被搬到另一文档(子窗关闭、面板回到主窗)→ 键盘栈、监听与焦点随之搬过去。

## 模块

| 文件 | 职责 |
|---|---|
| `src/design/Modal.tsx` | UI |

## 关键行为

### 渲染

- visible=false → 返 null
- visible=true → wm-modal-overlay > wm-modal-content
- size prop → data-size='sm/md/lg'
- className 与默认合并

### onClose

- 点击 overlay → onClose:仅当 **mousedown 与 click 的 target 都是 overlay 本身**;在内容区按下、拖到遮罩上松开
  (click 落在公共祖先 overlay)不关闭(避免拖选文字误关命令面板 / Quick Open、误拒授权弹窗)
- 点击 content → e.stopPropagation,**不**调 onClose
- Esc → preventDefault + onClose
- onClose 缺省 → overlay 不带 onClick(无 hover handler)

### 焦点

- 挂载时(commit 期 layout effect,同步):先把当前 activeElement 存 prevFocus,再**同步**聚焦第一个 focusable —— 不等下一帧,
  打开命令之后紧跟的按键(连打 / 高负载)进弹窗输入框,不落进后面的编辑器改动文档(VSCode `QuickInputController.show` 同步
  `inputBox.setFocus()`;`modal-sync-initial-focus.spec.tsx`)
- 例外:打开时焦点还在打开的菜单(`role="menu"`)里(右键菜单选了「移到废纸篓」)→ 不同步聚焦:Radix 菜单退场前其焦点陷阱
  把焦点拉回菜单,与下面的「拉回」互抢(同步递归到栈溢出);按键此时由菜单接住
- 兜底:下一帧焦点不在任何弹窗里、本弹窗仍在栈顶 → 再给一次初始焦点(上面的菜单例外;菜单卸载后焦点落到 body,不发 focusin,
  下面的「拉回」接不住)
- 打开期间父组件重渲、`onClose` 换身份:不重跑打开 / 关闭副作用(焦点不被还给打开前的元素),Esc 调最新的 onClose
- 没有 focusable → root.focus
- 容器自身(调用方经 props 传 `data-autofocus`)→ 初始焦点就是 role=dialog 容器,不落在任何按钮上(授权弹窗:出现时机由对方
  决定,用户打字中的空格 / 回车不能点下按钮);Tab 进第一个 focusable,Shift+Tab 回绕到最后一个(不逃出弹窗)
- 打开后、用户按键 / 点按之前,焦点被程序移到弹窗外(如资源管理器拖放后 headless-tree 在定时器里聚焦源行,
  晚于打开时的初始聚焦)→ 拉回初始焦点(对齐 VSCode Dialog 焦点离开即拉回);落到另一个 Modal
  (叠加弹出)、菜单 / 弹出层(`role=menu` / `listbox` / Radix popper)或本 Modal 不在栈顶时不管
- 用户按键 / 点按之后焦点被移到弹窗外(第 255 轮 A1:拖放移动确认框弹出后立刻按 Tab,树的轮询聚焦晚到,之后的 ↓ / ⌘⌫ / Enter
  作用于背后的树、叠出删除确认框删掉文件)→ 推迟到本轮任务结束再判断:弹窗仍开着 → 送回弹窗里最后获焦的元素(VSCode Dialog
  `focusout` 无「用户已操作」豁免,送回失去焦点的元素);对话框按钮的处理里先关框、命令再把焦点移到别处(关闭 tab 后聚焦新的
  活动编辑器)→ 弹窗已随同一次事件卸载,焦点以命令为准
- 卸载时:把焦点还给 prevFocus
- prevFocus 已被移除(如资源管理器重命名输入框:命令面板打开时失焦即提交重命名并卸载)→ 沿打开时记下的祖先链找第一个
  仍在文档里的祖先,聚焦其中的当前行(roving `tabindex="0"`),没有则聚焦该祖先自身(带 tabindex 时);不越过 body,
  不落到 body(VSCode QuickInputController.hide 沿父链找可见元素;`src/design/focus-return.ts`)

### 拖放(`modal-drag-block.spec.tsx`;e2e `modal-drop-block.spec.ts`)

- 打开期间,遮罩 / 内容上的 `dragenter` / `dragover` / `drop` 不冒泡到背后的界面(编辑器组 / dockview 放置区 / 资源管理器 /
  窗口级的原生与 React 监听):VSCode 对话框遮挡层盖住工作台,拖到遮罩上什么都不发生
- 从 Finder 拖来的文件(`Files`):`preventDefault` + `dropEffect='none'`(显示不可放置,也不触发浏览器默认的打开文件);
  其它拖动(文字)不改默认行为,对话框里的输入框照常可放入
- Quick Open / 命令面板同为 Modal(带遮罩,点遮罩关闭),同样拦下;刻意差异:VSCode quick input 非模态,拖到背后的编辑器照常打开

### Tab 循环

- 没 focusable + Tab → preventDefault
- Tab 在 last 上 → preventDefault + first.focus()
- Shift+Tab 在 first 上 → preventDefault + last.focus()
- 中间位置 Tab → 浏览器默认(我们不动)

### 视口(`modal-viewport.spec.ts`,按源码钉;600×400 实测见 e2e)

- `.wm-modal-content` 最高 `calc(100vh - 2rem)`,超出时内容区自身滚动(矮窗口下确认框 / 录键框 / 权限编辑的按钮仍可达)
- Quick Open / 命令面板的结果列表最高 `min(420px / 360px, 100vh - 8rem)`:随窗口高度收缩,输入框不被顶出窗口
  (VSCode Quick Input 列表随窗口高度收缩)
- 主窗 `minWidth: 400` / `minHeight: 270`(同 VSCode 主窗最小尺寸)

### 垂直位置 `placement`(`modal.spec.tsx` / `modal-viewport.spec.ts`;e2e `picker-top-placement.spec.ts`)

- 缺省 `center`:overlay `data-placement="center"`,内容垂直居中(确认框 / 授权 / 录键 / 工作区信任等普通对话框)
- `top`:overlay `data-placement="top"`,顶部对齐、顶边距 `var(--wm-modal-top-offset, 0px)`,内容最高
  `100vh - 偏移 - 1rem`。quick-pick 类选择器(Quick Open 含转到行 / `@` / `#`、命令面板、打开最近、主题 / 语言 / 编码选择器、
  切换窗口、定义 / 引用选择)用它:输入框不随结果数上下跳(此前居中:⌘P 空查询 y≈178 → 1 个结果 y≈370)。VSCode
  `quickInputController.layout` 的 top = `titleBarOffset`(`layout.ts` quickPickTop:无命令中心时 = 标题栏高度)
- 偏移由应用外壳给:macOS 主窗 `TitleBar` 把自身底边写进所在文档的 `--wm-modal-top-offset`(随尺寸 / 缩放更新,卸载时移除;
  改缩放级别时窗口 resize 先于标题栏反向缩放更新、标题栏自身尺寸不变,故反向缩放提交后重新测量,不停在上一次缩放的底边);
  无应用内标题栏的窗口(Windows / Linux 原生标题栏、popout 子窗)为 0。设计层本身不认识标题栏

### 打开状态订阅

- `hasOpenModal()`:当前是否有 visible 的 Modal(主窗与 popout 子窗文档合计)
- `subscribeOpenModals(listener)`:仅在「有 / 无打开的 Modal」切换时调用 listener(叠加第二个不通知);返回退订函数
- 通用 API,不含业务;toast 用它在模态遮罩期间暂停自动消失(`unified-toast-notification` T24)
- `getTopModalContent(doc)`:该文档最后打开、仍可见的 Modal 内容节点(`.wm-modal-content`),无模态时为 `null`。
  `aria-modal` 让读屏忽略对话框外的节点,全局播报据此把 live region 放进顶层模态(`live-announcer` A3)
