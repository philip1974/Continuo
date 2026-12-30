// tab 右键菜单(VSCode 编辑器标签右键:关闭 / 关闭其他 / 关闭右侧 / 关闭已保存 / 全部关闭,文件 tab 另有复制路径等)。
// 编辑器文件 tab(EditorHeader)与 dock 面板 tab(SharedTab)共用外壳:Radix ContextMenu + design MenuItem(同 Explorer /
// 终端右键菜单)。菜单项在打开时才构建;菜单画在 tab 所在文档(popout 子窗的 tab 菜单画在子窗)。
// 键盘:tab 聚焦时 Shift+F10 / 菜单键在 tab 左下角打开。BDD: src/__tests__/tab-context-menu/
// 列表行(搜索结果 / 设置项 / 快捷键)的右键菜单复用同一外壳,keyboardAnchor 指定键盘打开时的定位元素。
// BDD: src/__tests__/list-context-menus/

import * as Menu from '@radix-ui/react-context-menu';
import { useCallback, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { MenuItem } from '@/design';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';
import { dispatchContextMenuAt, isContextMenuKey } from './context-menu-key';
import { useLongPressContextMenu } from './long-press-context-menu';
import { CONTEXT_MENU_CONTENT_CLASS_NAME, focusContextMenuTargetIfLost, useDismissContextMenu } from './menu-surface';

export type TabMenuEntry =
  | {
      readonly label: string;
      readonly onSelect: () => void;
      readonly disabled?: boolean;
      /** 右侧键位提示(如关闭的「⌘W」,design MenuItem shortcut 槽)。 */
      readonly shortcut?: string;
      /**
       * 该项随后打开自聚焦的输入框(如终端「重命名…」):关闭菜单时不把焦点还给 tab(同 Explorer menu-close-focus 的
       * skipOnce),否则 Radix 的还原会抢走输入框焦点。其它关闭路径照常还原。
       */
      readonly opensFocusedInput?: boolean;
    }
  | 'separator';

/**
 * 聚焦的 tab 上按 Shift+F10 / 菜单键 → 在该元素(或 keyboardAnchor 给出的元素)处派发 contextmenu(冒泡到 Trigger 打开菜单)。
 */
function openFromKeyboard(
  event: KeyboardEvent<HTMLElement>,
  keyboardAnchor: ((target: HTMLElement) => HTMLElement | null) | undefined,
): void {
  if (!isContextMenuKey(event.nativeEvent)) return;
  // 阻止 Windows 再按默认行为派发一次 contextmenu。
  event.preventDefault();
  event.stopPropagation();
  const target = event.target as HTMLElement;
  dispatchContextMenuAt(keyboardAnchor?.(target) ?? target);
}

export function TabContextMenu({
  entries,
  keyboardAnchor,
  focusOnClose,
  onOpenChange,
  children,
}: {
  /** 打开时调用一次,构建菜单项。 */
  readonly entries: () => readonly TabMenuEntry[];
  /**
   * 键盘(Shift+F10 / 菜单键)打开时菜单定位的元素(须在触发区内,contextmenu 由它冒泡到 Trigger);缺省 / 返回 null = 焦点元素。
   * 如搜索结果树焦点在树容器上(aria-activedescendant)→ 定位到活动行;设置项 → 行上的「更多操作」按钮(VSCode 同)。
   */
  readonly keyboardAnchor?: (target: HTMLElement) => HTMLElement | null;
  /**
   * 菜单关闭、焦点已丢失、且打开前焦点在触发区(tab)上时把焦点交给这里(返回是否聚焦成功;失败退回打开前的焦点)。编辑器 / dock tab 传「该组的活动编辑器 /
   * 面板」:VSCode editorTabsControl onTabContextMenu `onHide: () => this.groupsView.activeGroup.focus()`(右键按下已把焦点移到
   * tab 上,还原到 tab 则之后键入不进编辑器)。缺省 = 回打开前的焦点(列表行:VSCode 列表菜单关闭后焦点回列表)。
   */
  readonly focusOnClose?: () => boolean;
  /**
   * 菜单开 / 关(与本组件的 open 同步)。菜单开着时每次渲染都重新调用 entries:调用方若做了 memo,可在开着期间订阅菜单项依赖的
   * 状态以触发重渲(如编辑器 tab 的「关闭右侧」随 tab 列表变化)。
   */
  readonly onOpenChange?: (open: boolean) => void;
  /** 触发区(单个元素,Radix asChild 合并 contextmenu / keydown 处理)。 */
  readonly children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [portalHost, setPortalHost] = useState<HTMLElement | undefined>(undefined);
  const skipFocusRestoreRef = useRef(false);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  // 打开前的焦点就在触发区(右键按下 / Shift+F10 时在 tab 上)→ 关闭时交给 focusOnClose;否则(macOS ⌃+单击不移焦)回原处
  const prevOnTriggerRef = useRef(false);
  // 外部拖入 / 窗口失焦关闭:只卸载内容(见 menu-surface),Radix 内部 open 留作 true → 触发区 data-state 按本组件的 open
  //(设置项行的「更多操作」按钮靠 group-data-[state=open] 显示)。
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const dismissContextMenu = useDismissContextMenu(
    useCallback(() => {
      setOpen(false);
      onOpenChangeRef.current?.(false);
    }, []),
  );
  // 菜单开着、以及关闭后到焦点还原为止(Radix 卸载后 setTimeout 里才调 onCloseAutoFocus)触发区带 data-menu-open:
  // 搜索结果树保持活动选中色(tree-active,见 tailwind.css),关菜单不闪一帧非活动。
  const [menuActive, setMenuActive] = useState(false);
  // 触摸 / 笔长按 = 在按下处右键:下面 onContextMenu 的登记(打开前焦点、popout 宿主)与行上的登记照常(见 long-press-context-menu)。
  const longPress = useLongPressContextMenu();
  return (
    <Menu.Root
      onOpenChange={(next) => {
        if (next && !longPress.acceptOpen()) return;
        setOpen(next);
        onOpenChange?.(next);
        if (next) setMenuActive(true);
      }}
    >
      <Menu.Trigger
        data-state={open ? 'open' : 'closed'}
        data-menu-open={menuActive ? '' : undefined}
        asChild
        // 别的菜单开着时右键本处:焦点还在旧菜单 / 已丢失 → 先给到右键的 tab / 行(见 focusContextMenuTargetIfLost)。
        // 捕获阶段:早于触发区自己的 contextmenu(搜索结果树据此设活动行,获焦时的「默认首行」不得盖过它)。
        onContextMenuCapture={focusContextMenuTargetIfLost}
        onPointerDown={longPress.onPointerDown}
        onContextMenu={(e) => {
          longPress.onContextMenu(e);
          // 记下打开前的焦点(右键按下 / Shift+F10 时在 tab 上),按触发区所在文档取 —— popout 子窗里全局 document 是主窗。
          // 不直接用 currentTarget:编辑器 tab 的触发区是 display:contents 包裹层,不可聚焦。
          // 不用 instanceof HTMLElement:子窗元素属子窗 realm。
          const active = e.currentTarget.ownerDocument.activeElement as HTMLElement | null;
          restoreFocusRef.current = active !== null && typeof active.focus === 'function' ? active : null;
          prevOnTriggerRef.current = active !== null && e.currentTarget.contains(active);
          setPortalHost(e.currentTarget.ownerDocument.body);
        }}
        onKeyDown={(e) => openFromKeyboard(e, keyboardAnchor)}
      >
        {children}
      </Menu.Trigger>
      {open && (
        <Menu.Portal container={portalHost}>
          <Menu.Content
            ref={dismissContextMenu}
            // ↑↓ 到头回绕(VSCode 菜单同)
            loop
            className={CONTEXT_MENU_CONTENT_CLASS_NAME}
            collisionPadding={8}
            onCloseAutoFocus={(e) => {
              // 焦点还原自己做:Radix FocusScope 按全局 document(主窗)记录 / 还原打开前焦点,popout 子窗里的 tab
              // 菜单关闭后焦点会落到子窗 body。改为还原到触发区所在文档里打开前的焦点。
              // 只在焦点已丢失(随菜单卸载落到 body / 脱离文档)时还原:动作自己移动了焦点(如「向右拆分」聚焦新组的
              // 编辑器)、点菜单外部时焦点进了被点的元素,都以那里为准(VSCode 同);点外部而焦点没去处(popout 子窗里
              // 点到的元素被菜单的 pointer-events:none 挡住、拿不到焦点)→ 回到打开前的焦点,不丢输入。
              e.preventDefault();
              setMenuActive(false);
              const skip = skipFocusRestoreRef.current;
              skipFocusRestoreRef.current = false;
              const prev = restoreFocusRef.current;
              restoreFocusRef.current = null;
              const prevOnTrigger = prevOnTriggerRef.current;
              prevOnTriggerRef.current = false;
              if (!skip && prev?.isConnected && focusWithinOrLost(prev.ownerDocument, null)) {
                if (!(prevOnTrigger && focusOnClose?.())) prev.focus({ preventScroll: true });
              }
              // 选中的项:焦点回到 tab 后(同一任务内的微任务)再执行。
              const pending = pendingActionRef.current;
              if (pending) {
                pendingActionRef.current = null;
                queueMicrotask(pending);
              }
            }}
          >
            {entries().map((entry, i) =>
              entry === 'separator' ? (
                <Menu.Separator key={`sep-${i}`} className="my-1 h-px bg-line" />
              ) : (
                <Menu.Item
                  key={entry.label}
                  asChild
                  onSelect={() => {
                    // 菜单项一律等菜单关闭、焦点还原到 tab 后再执行(VSCode 同:菜单动作在菜单关闭后运行)。菜单还开着时执行,
                    // 动作同步移走的焦点(如「在资源管理器视图中显示」聚焦文件树的行)会被模态菜单的焦点圈拉回菜单项、关闭后
                    // 又还原到 tab;动作打开的确认框的初始焦点也会被 Radix 卸载后(setTimeout)的还原抢走。先还原再执行,
                    // 不移动焦点的动作看到的焦点在 tab 上(与 ⌘W / 点 × 同:关掉活动 tab 后焦点进新的活动编辑器 / 面板)。
                    if (entry.opensFocusedInput) skipFocusRestoreRef.current = true;
                    pendingActionRef.current = entry.onSelect;
                  }}
                  disabled={entry.disabled}
                >
                  <MenuItem disabled={entry.disabled} shortcut={entry.shortcut}>
                    {entry.label}
                  </MenuItem>
                </Menu.Item>
              ),
            )}
          </Menu.Content>
        </Menu.Portal>
      )}
    </Menu.Root>
  );
}
