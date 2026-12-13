import { useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from 'react';
import { isImeComposing } from './ime';
import { focusWithinOrLost } from './focus-within-or-lost';
import { captureFocusReturn, focusReturnTarget, type FocusReturn } from './focus-return';

type ModalSize = 'sm' | 'md' | 'lg';
type ModalPlacement = 'center' | 'top';

/**
 * Props for a focus-trapped modal surface.
 *
 * Use for dialogs such as `<Modal visible onClose={close}>...</Modal>`.
 * `visible` is required, `onClose` is optional, and children are rendered only when visible.
 */
export interface ModalProps extends HTMLAttributes<HTMLDivElement> {
  /** Whether the modal is mounted and focus-trapped. No default. */
  readonly visible: boolean;
  /** Dialog content. No default. */
  readonly children: ReactNode;
  /** Called on Escape, or on an overlay click whose press also started on the overlay. Optional. */
  readonly onClose?: () => void;
  /** Width preset.`sm` (480px / 默认 / permission / auth) | `md` (560px / command palette) |
   * `lg` (640px / quick open / file picker). 取代调用方 `!max-w-[Npx]` 的零散写法。 */
  readonly size?: ModalSize;
  /** Vertical placement. `center` (default, dialogs) | `top` (quick-pick style pickers: pinned near the top at
   * `--wm-modal-top-offset`, so the input does not move as the result list grows or shrinks). */
  readonly placement?: ModalPlacement;
}

/** 焦点陷阱认定的可聚焦元素(授权弹窗的防误触守卫复用,须同一口径)。 */
export const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Continuo-local 微调:多 Modal 叠加时,键盘(Esc/Tab)只由最顶层(最后打开)的 Modal 处理。
// 若每个 Modal 都在 document 挂独立 keydown 监听,叠加时单次 Esc 会连带触发所有打开 Modal 的 onClose ——
// CommandPalette 开着时 agent 推来的 AgentAuthPrompt(onClose=deny)/ PermissionPrompt(onClose=denyAll)
// 会被这次 Esc 静默拒绝(安全决策被误触)。见第十八轮 P1-AU。
// 栈按 Modal 所在文档分开:dockview popout 子窗与主窗的按键互不传播,各文档只看自己的栈顶 —— 共用一个栈时,子窗
// 确认框开着、主窗又弹出授权框,子窗框的 Esc / Tab 焦点陷阱就失效(反之亦然)。
const modalKeyStacks = new WeakMap<Document, symbol[]>();

function modalKeyStackOf(doc: Document): symbol[] {
  let stack = modalKeyStacks.get(doc);
  if (stack === undefined) {
    stack = [];
    modalKeyStacks.set(doc, stack);
  }
  return stack;
}

// 打开中的 Modal 总数(所有文档合计)与订阅者:供上层在「有模态遮罩」时调整行为(如暂停被遮住的浮层计时)。
let openModalCount = 0;
const openModalListeners = new Set<() => void>();

function changeOpenModalCount(delta: 1 | -1): void {
  const before = openModalCount > 0;
  openModalCount += delta;
  if (before !== openModalCount > 0) {
    for (const listener of [...openModalListeners]) listener();
  }
}

/** 当前是否有打开(visible)的 Modal —— 任一文档(主窗或 popout 子窗)均计入。 */
export function hasOpenModal(): boolean {
  return openModalCount > 0;
}

/**
 * 该文档(主窗或某个 popout 子窗)里打开的 Modal 是否多于 `besides` 个。工作台快捷键据此在对话框打开时不执行
 *(对齐 VSCode);调用方自己的 Modal 不算时传 1(如 Quick Open / 命令面板的开关键)。
 */
export function hasOpenModalIn(doc: Document, besides = 0): boolean {
  return (modalKeyStacks.get(doc)?.length ?? 0) > besides;
}

// 每个打开中的 Modal 的内容节点(按其键盘栈条目):供 getTopModalContent 查询顶层模态。
const modalContents = new Map<symbol, HTMLElement>();
// 每个打开中的 Modal 的「聚焦初始焦点」:叠放时上层关闭,焦点交给仍开着的栈顶对话框(见关闭清理)。
const modalFocusInitials = new Map<symbol, () => void>();

/**
 * 该文档最后打开、仍可见的 Modal 内容节点(`.wm-modal-content`);没有时为 null。`aria-modal` 让读屏忽略对话框外的
 * 节点,需要在模态打开时仍被读到的内容(如全局播报 live region)可放进这里。
 */
export function getTopModalContent(doc: Document): HTMLElement | null {
  const stack = modalKeyStacks.get(doc);
  const top = stack?.[stack.length - 1];
  return top === undefined ? null : (modalContents.get(top) ?? null);
}

/** 订阅「是否有打开的 Modal」的变化(仅在有 / 无切换时调用 listener);返回退订函数。 */
export function subscribeOpenModals(listener: () => void): () => void {
  openModalListeners.add(listener);
  return () => {
    openModalListeners.delete(listener);
  };
}

// Continuo-local 微调(a11y A20):初始焦点优先落到调用方用 [data-autofocus] 显式标记的可聚焦元素(如 ConfirmDialog 的确认
// 按钮),找不到再回退第一个可聚焦元素(不忽略调用方意图、一律聚焦 first)。用 data-autofocus 而非 React autoFocus:后者在
// commit 期 imperatively 聚焦、不渲染 DOM 属性(无法在此查到),且早于 Modal 记下打开前焦点,污染 prevFocus 还原。
// 弹窗容器自身标 [data-autofocus](调用方经 props 传入)→ 初始焦点落在容器上、不落在任何按钮上:出现时机由对方决定的
// 授权弹窗(用户可能正在打字,空格 / 回车不能落在按钮上),读屏仍读出 aria-labelledby / describedby,Tab 进入按钮。
function focusModalInitial(root: HTMLElement | null): void {
  if (root == null) return;
  if (root.hasAttribute('data-autofocus')) {
    root.focus();
    return;
  }
  const explicit = root.querySelector<HTMLElement>('[data-autofocus]:not([disabled])');
  if (explicit != null) {
    explicit.focus();
    return;
  }
  const first = root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)[0];
  if (first != null) first.focus();
  else root.focus();
}

export function Modal({
  visible,
  children,
  className,
  onClose,
  size = 'sm',
  placement = 'center',
  ...rest
}: ModalProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const prevFocusRef = useRef<FocusReturn | null>(null);
  const keyIdRef = useRef<symbol | null>(null);
  const overlayPressedRef = useRef(false);
  if (keyIdRef.current == null) keyIdRef.current = Symbol('modal');
  // 键盘监听经 ref 读最新 onClose:下面的 effect 只随 visible 重跑 —— 随 onClose 身份重跑会在打开期间做一次「关闭清理」
  //(把焦点还给打开前的编辑器),而初始焦点只在打开时给一次,不会再拉回。
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });

  // layout effect(commit 期、绘制前):打开时同步记下打开前的焦点、再同步把焦点移入弹窗(对齐 VSCode
  // QuickInputController.show 同步 inputBox.setFocus())。打开命令之后紧跟的按键(连打、高负载下排在下一帧之前)都进弹窗,
  // 不落进后面的编辑器改动文档;先记再聚焦,记下的仍是打开前的焦点。焦点拉回 / 键盘监听同时装上,中间没有空档。
  useLayoutEffect(() => {
    if (!visible) return undefined;

    // 键盘 / 焦点都按 Modal 内容所在文档处理:面板弹出到 dockview popout 子窗时,Modal 随面板经 portal
    // 渲染在子窗 DOM,而代码运行在主窗(globalThis.document 是主窗)。Modal 自身不 portal,内容即在此文档。
    // 打开期间内容可能被搬到另一文档(popout 子窗关闭,面板随组搬回主窗;React 树不变、本 effect 不重跑)→ 下面的 moved 观察器把栈条目、
    // 监听与焦点一起搬过去,故 doc / modalKeyStack 可变。
    let doc = contentRef.current?.ownerDocument ?? globalThis.document;
    prevFocusRef.current = captureFocusReturn(doc.activeElement as HTMLElement | null);

    const keyId = keyIdRef.current!;
    let modalKeyStack = modalKeyStackOf(doc);
    modalKeyStack.push(keyId);
    // 卸载清理时 ref 已被 React 清空,先留住内容节点供关闭时判断焦点是否还在弹窗里。
    const content = contentRef.current;
    if (content != null) modalContents.set(keyId, content);
    changeOpenModalCount(1);

    const focusInitial = () => focusModalInitial(contentRef.current);
    modalFocusInitials.set(keyId, focusInitial);

    // 焦点被移出弹窗(如 headless-tree 拖放后在定时器里轮询聚焦源行,晚于打开时的初始聚焦)→ 拉回(对齐 VSCode Dialog
    // focusout:焦点去向不在对话框内即送回失去焦点的元素)。落到另一个 Modal(叠加弹出,含其 commit 期 autoFocus)、菜单 /
    // 弹出层(portal 到 body 的 role=menu / listbox / Radix popper)或本 Modal 已不在栈顶时不管。
    // 用户按键 / 点按之前:同步拉回到初始焦点。之后:推迟到本轮任务结束再判断 —— 对话框按钮的处理里先关框再执行的命令会同步把焦点
    // 移到别处(关闭 tab 后聚焦新的活动编辑器),那时本框已随同一次事件卸载(清理取消计时),焦点以命令为准;框仍开着(焦点是被背后
    // 的界面抢走的,如拖放移动确认框弹出后用户立刻按 Tab)→ 送回框里最后获焦的元素,按键不落到背后的树上。
    let userActed = false;
    const markUserActed = () => {
      userActed = true;
    };
    let lastInside: HTMLElement | null = null;
    let pullBackTimer: ReturnType<typeof setTimeout> | undefined;
    const isAllowedOutside = (el: Element | null): boolean =>
      el == null ||
      typeof el.closest !== 'function' ||
      el.closest('.wm-modal-content, [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]') != null;
    const pullBack = () => {
      const root = contentRef.current;
      if (lastInside != null && lastInside.isConnected && root?.contains(lastInside) === true) lastInside.focus();
      else focusInitial();
    };
    const handleFocusIn = (e: FocusEvent) => {
      if (modalKeyStack[modalKeyStack.length - 1] !== keyId) return;
      const target = e.target as Element | null;
      if (target == null || typeof target.closest !== 'function') return;
      if (contentRef.current?.contains(target) === true) {
        lastInside = target as HTMLElement;
        return;
      }
      if (isAllowedOutside(target)) return;
      if (!userActed) {
        focusInitial();
        return;
      }
      clearTimeout(pullBackTimer);
      pullBackTimer = setTimeout(() => {
        if (modalKeyStack[modalKeyStack.length - 1] !== keyId) return;
        const active = doc.activeElement;
        if (active == null || active === doc.body || isAllowedOutside(active)) return;
        pullBack();
      }, 0);
    };

    const handleKey = (e: globalThis.KeyboardEvent) => {
      // 只有栈顶(最后打开)的 Modal 处理键盘,叠加时背后的 Modal 不被连带 Esc 关闭。
      if (modalKeyStack[modalKeyStack.length - 1] !== keyId) return;
      const close = onCloseRef.current;
      if (e.key === 'Escape' && close != null) {
        // 输入法组合中的 Esc 是取消组合(拼音 / 日文候选),不是关闭弹窗 —— 否则 Quick Open / 命令面板里取消候选会
        // 连带关掉面板、丢掉已输入的查询(各输入框处理自身 Esc 前都已判,Modal 的 document 级监听此前漏了)。
        if (isImeComposing(e)) return;
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== 'Tab') return;
      const root = contentRef.current;
      if (root == null) return;
      const focusables = root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (first == null || last == null) {
        e.preventDefault();
        return;
      }
      const active = doc.activeElement;
      // 焦点在容器自身(初始焦点):Shift+Tab 浏览器会把焦点移出弹窗 → 回绕到最后一个(Tab 自然进入第一个)。
      if (e.shiftKey && active === root) {
        e.preventDefault();
        last.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    // 拖放不穿透遮罩(VSCode 对话框遮挡层盖住工作台,拖到遮罩上什么都不发生):遮罩 / 内容上的拖动事件不冒泡到背后的界面
    //(编辑器组 / dockview 放置区 / 资源管理器 / 窗口级的原生与 React 监听都在祖先上);从 Finder 拖来的文件显示「不可放置」、
    // 不触发 drop(也不触发浏览器默认的打开文件)。其它拖动(文字)不改默认行为,对话框里的输入框照常可放入。
    const overlay = overlayRef.current;
    const blockDrag = (e: DragEvent) => {
      e.stopPropagation();
      const types = e.dataTransfer?.types;
      if (types == null || !Array.prototype.includes.call(types, 'Files')) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'none';
    };
    const dragTypes = ['dragenter', 'dragover', 'drop'] as const;
    for (const type of dragTypes) overlay?.addEventListener(type, blockDrag);

    const listen = (on: boolean) => {
      if (on) {
        doc.addEventListener('keydown', handleKey);
        doc.addEventListener('focusin', handleFocusIn, true);
        doc.addEventListener('keydown', markUserActed, true);
        doc.addEventListener('pointerdown', markUserActed, true);
      } else {
        doc.removeEventListener('keydown', handleKey);
        doc.removeEventListener('focusin', handleFocusIn, true);
        doc.removeEventListener('keydown', markUserActed, true);
        doc.removeEventListener('pointerdown', markUserActed, true);
      }
    };
    listen(true);

    // 内容被搬到另一文档(popout 子窗关闭 → 面板随组回到主窗)→ 栈条目与监听跟过去、焦点进框:否则框留在主窗却键盘失效(Esc / Tab
    // 挂在已关的子窗)、背后正文拿着焦点,主窗也不知道有模态框(热键照常)。观察原文档的子树变动(搬走即触发)。
    const moved = new MutationObserver(() => {
      const next = contentRef.current;
      if (next == null || !next.isConnected || next.ownerDocument === doc) return;
      listen(false);
      moved.disconnect();
      const idx = modalKeyStack.lastIndexOf(keyId);
      if (idx >= 0) modalKeyStack.splice(idx, 1);
      doc = next.ownerDocument;
      modalKeyStack = modalKeyStackOf(doc);
      modalKeyStack.push(keyId);
      lastInside = null;
      listen(true);
      moved.observe(doc, { childList: true, subtree: true });
      focusInitial();
    });
    moved.observe(doc, { childList: true, subtree: true });
    // 例外:此刻焦点还在打开的菜单里(右键菜单选了「移到废纸篓」)→ 不同步聚焦:Radix 菜单退场前其焦点陷阱会把焦点拉回菜单,
    // 与上面的拉回互相抢(同步递归到栈溢出)。按键此时由菜单接住,不进编辑器。
    const opener = doc.activeElement;
    if (opener == null || typeof opener.closest !== 'function' || opener.closest('[role="menu"]') == null) focusInitial();
    // 下一帧焦点不在任何弹窗里且本弹窗仍在栈顶 → 再给一次初始焦点:上面的菜单例外;菜单卸载后焦点落到 body(不发 focusin,
    // 拉回接不住)。
    const raf = requestAnimationFrame(() => {
      if (modalKeyStack[modalKeyStack.length - 1] !== keyId) return;
      const active = doc.activeElement;
      if (active != null && typeof active.closest === 'function' && active.closest('.wm-modal-content') != null) return;
      focusInitial();
    });

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(pullBackTimer);
      moved.disconnect();
      for (const type of dragTypes) overlay?.removeEventListener(type, blockDrag);
      listen(false);
      const idx = modalKeyStack.lastIndexOf(keyId);
      if (idx >= 0) modalKeyStack.splice(idx, 1);
      modalContents.delete(keyId);
      modalFocusInitials.delete(keyId);
      changeOpenModalCount(-1);
      // 只在焦点仍在弹窗里(内容已随关闭移除 → 落到 body)时还原;关闭期间焦点已被移到弹窗外(如命令面板执行的
      // 命令聚焦了别处)→ 不覆盖(VSCode Quick Input 同:隐藏后命令自己的焦点为准)。打开前的焦点元素已被移除(如
      // 资源管理器重命名输入框随命令面板打开失焦提交而卸载)→ 回到它原所在面板的当前行(focusReturnTarget),不落到 body。
      if (!focusWithinOrLost(doc, content)) return;
      const prev = prevFocusRef.current;
      const target = prev === null ? null : focusReturnTarget(prev);
      // 本文档还有别的对话框开着(两个框叠放、关掉的是上层)→ 焦点进仍开着的栈顶对话框:打开前的焦点就在它里面 → 回到那里,
      // 否则落到它的初始焦点(默认按钮)。还给打开前的编辑器会让下层「是否保存」开着时键入改了后面的文档(VSCode Dialog 模态期间
      // 焦点不离开仍开着的对话框)。
      const top = modalKeyStack[modalKeyStack.length - 1];
      if (top !== undefined) {
        if (target !== null && modalContents.get(top)?.contains(target) === true) target.focus();
        else modalFocusInitials.get(top)?.();
        return;
      }
      if (target !== null) target.focus();
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      ref={overlayRef}
      className="wm-modal-overlay"
      data-placement={placement}
      // 只有「按下与松开都在遮罩本身」才算点遮罩:在内容区按下(拖选输入框文字)、拖到遮罩上松开时,
      // 浏览器把 click 派给公共祖先(遮罩),据此关闭会丢掉命令面板 / Quick Open 的查询、误拒授权弹窗。
      onMouseDown={(e) => {
        overlayPressedRef.current = e.target === e.currentTarget;
      }}
      onClick={
        onClose != null
          ? (e) => {
              const pressedOnOverlay = overlayPressedRef.current;
              overlayPressedRef.current = false;
              if (pressedOnOverlay && e.target === e.currentTarget) onClose();
            }
          : undefined
      }
    >
      {/* Continuo-local 微调(a11y):content 标记为 role=dialog + aria-modal,配合已有 focus
          trap 成完整无障碍弹窗。**移除 overlay 原 aria-hidden="true"** —— 它包裹了 content,
          会让屏幕阅读器忽略整个弹窗内容、且焦点被 trap 进 aria-hidden 子树。role/aria-modal 置于 {...rest} 前,允许调用方覆盖(如传 aria-labelledby)。 */}
      <div
        role="dialog"
        aria-modal="true"
        {...rest}
        ref={contentRef}
        tabIndex={-1}
        data-size={size}
        onClick={(e) => {
          e.stopPropagation();
        }}
        className={`wm-modal-content${className != null ? ` ${className}` : ''}`}
      >
        {children}
      </div>
    </div>
  );
}
