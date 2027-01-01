// 「搜索框(combobox)+ 虚拟化 listbox」的共享列表机制(重构:CommandPalette 与 QuickOpenModal
// 此前逐段复制 virtualizer 接线 / 越界钳制 / 滚动跟随 / 键盘导航 / combobox·listbox·option 的
// ARIA 属性;a11y A15/A100/A101/A111/A112 与 race R48/R49 每次都要两边同步)。
//
// 模式:焦点始终留在输入框,上下键移动 listbox 的「虚拟选中」,Enter 触发当前项。
// 两个组件只保留:数据源 / 过滤、行内容、空态分支、Enter 的业务动作。
//
// BDD: src/__tests__/picker-shared/

import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import { useVirtualizer, type Range, type VirtualItem } from '@tanstack/react-virtual';
import { rangeWithPinnedIndex } from '@/lib/virtual-range';
import { isImeComposing } from '@/design/ime';
import { measurePageNavGeometry, pageNavTarget } from '@/lib/list-page-nav';
import { isMacRuntime } from '@/lib/path-cross';

/** 选择器滚动容器的上下 padding(py-1)。 */
export const PICKER_SCROLL_PADDING_Y = 4;

/** 单趟判断 index 是否在 virtualizer 当前渲染窗口内。 */
export function isVirtualIndexRendered(
  virtualItems: readonly { readonly index: number }[],
  selectedIndex: number,
): boolean {
  for (const item of virtualItems) {
    if (item.index === selectedIndex) return true;
  }
  return false;
}

export interface UsePickerListOptions {
  /** DOM id 前缀:listbox = `${idPrefix}-listbox`,option = `${idPrefix}-option-${index}`。 */
  readonly idPrefix: string;
  /** 过滤后的逻辑全集长度(只渲染可视窗口)。 */
  readonly count: number;
  readonly selectedIndex: number;
  readonly rowHeight: number;
  readonly overscan: number;
  readonly moveSelection: (delta: number, max: number) => void;
  readonly clampSelection: (len: number) => void;
  /** Enter:调用方按 index 取项并执行(index 可能越界,自行判空);e 供看修饰键(打开最近 ⌘Enter = 在新窗口打开)。 */
  readonly onEnter: (index: number, e: React.KeyboardEvent<HTMLInputElement>) => void;
  /**
   * 快速导航键(VSCode quickNavigate:Quick Open 文件模式的 ⌘P / ⇧⌘P、打开最近的 ⌃R / ⌃⇧R):返回 1 / -1 = 选中下一 / 上一项,
   * null = 不是。按下即移动(拦默认、不冒泡到 document 级的开关热键 / 命令分发);之后松开该组合里的 ⌘ / ⌃ / ⌥(或单独的 ⇧)
   * 执行选中项一次(onEnter)。
   */
  readonly quickNavigateKey?: (e: KeyboardEvent) => 1 | -1 | null;
}

/** 快速导航按下时的修饰键(松开其中之一即执行)。 */
interface QuickNavigateMods {
  readonly meta: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
}

/**
 * keyup 是否松开了快速导航组合里的修饰键。Ported from microsoft/vscode `QuickPick.registerQuickNavigation`
 *(src/vs/platform/quickinput/browser/quickInput.ts,MIT):⇧ 只在没有其它修饰键仍按着时算(⇧⌘P 先松 ⇧ 不执行)。
 */
function releasedQuickNavigateKey(mods: QuickNavigateMods, e: React.KeyboardEvent): boolean {
  switch (e.key) {
    case 'Shift':
      return mods.shift && !e.ctrlKey && !e.altKey && !e.metaKey;
    case 'Alt':
      return mods.alt;
    case 'Control':
      return mods.ctrl;
    case 'Meta':
      return mods.meta;
    default:
      return false;
  }
}

export interface PickerComboboxProps {
  readonly role: 'combobox';
  readonly 'aria-expanded': true;
  readonly 'aria-controls': string | undefined;
  readonly 'aria-activedescendant': string | undefined;
  readonly onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  readonly onKeyUp: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}

export interface PickerListboxProps {
  readonly id: string;
  readonly role: 'listbox';
  readonly style: React.CSSProperties;
}

export interface PickerOptionProps {
  readonly id: string;
  readonly role: 'option';
  readonly 'aria-selected': boolean;
  readonly 'aria-setsize': number;
  readonly 'aria-posinset': number;
  readonly style: React.CSSProperties;
}

export interface PickerList {
  /** 挂到滚动容器。 */
  readonly scrollRef: React.RefObject<HTMLDivElement | null>;
  readonly virtualItems: readonly VirtualItem[];
  /** 展开到搜索 <Input>。 */
  readonly comboboxProps: PickerComboboxProps;
  /** 展开到 <ul>(仅在有结果时渲染它)。 */
  readonly listboxProps: PickerListboxProps;
  /** 展开到每个可视行 <li>。 */
  readonly getOptionProps: (row: VirtualItem) => PickerOptionProps;
}

export function usePickerList(opts: UsePickerListOptions): PickerList {
  const { idPrefix, count, selectedIndex, moveSelection, clampSelection, onEnter, quickNavigateKey } = opts;
  const { rowHeight } = opts;
  const scrollRef = useRef<HTMLDivElement>(null);
  const quickNavigateRef = useRef<QuickNavigateMods | null>(null);
  // 退出快速导航(清状态、摘掉失焦监听);null = 未在快速导航
  const endQuickNavigateRef = useRef<(() => void) | null>(null);
  useEffect(() => () => endQuickNavigateRef.current?.(), []);
  const keepSelectedRange = useCallback((range: Range) => rangeWithPinnedIndex(range, selectedIndex), [selectedIndex]);
  const rowVirtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: opts.overscan,
    // 各选择器的滚动容器都带 py-1(4px):listbox 在滚动内容里下移 4px,virtualizer 不知道 → scrollToIndex 把行底对齐到视口底时
    // 实际差 4px 被裁(PageDown / ↓ 滚入的行看不全)。按底部留 4px 对齐。
    scrollPaddingEnd: PICKER_SCROLL_PADDING_Y,
    // 选中项常驻渲染(rangeWithPinnedIndex,同资源管理器焦点行):滚轮把它滚出视口后 aria-activedescendant 仍指向它
    rangeExtractor: keepSelectedRange,
  });

  // race(R48/R49):列表动态变短时把 selectedIndex 钳回 [0,len-1],防 Enter 读越界项 + 高亮/滚动
  // 悬空。须在下方 scroll effect 之前生效(声明在前 → 同次提交里先钳后滚)。
  useEffect(() => {
    clampSelection(count);
  }, [count, clampSelection]);

  // 键盘改 selectedIndex → 滚到可视区(虚拟化后选中行可能未挂载)。
  useEffect(() => {
    if (count === 0) return;
    rowVirtualizer.scrollToIndex(selectedIndex);
  }, [selectedIndex, count, rowVirtualizer]);

  // a11y(A112,A111 后续):aria-activedescendant 只能指向 DOM 中真实挂载的 option。虚拟列表里
  // 选中项可能逻辑有效但不在渲染窗口内(scrollToIndex 滚入前的瞬态)→ 须校验其在渲染窗口内。
  const virtualItems = rowVirtualizer.getVirtualItems();
  const activeOptionRendered = isVirtualIndexRendered(virtualItems, selectedIndex);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    // IME 组合中的 Enter / 方向键属于输入法(确认 / 切换候选),不执行也不移动选择。
    if (isImeComposing(e.nativeEvent)) return;
    const nav = quickNavigateKey?.(e.nativeEvent) ?? null;
    if (nav !== null) {
      e.preventDefault();
      e.stopPropagation();
      // VSCode navigate:列表无项时不移动、不进入快速导航
      if (count === 0) return;
      moveSelection(nav, count);
      quickNavigateRef.current = { meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey };
      // 窗口失焦(⌘Tab 切走后在别处松开 ⌘)→ 退出快速导航,回来后松开修饰键不执行。VSCode 的 Quick Open 失焦即关闭
      //(closeOnFocusLost),快速导航随之结束;这里只清状态、不关闭。按选择器所在窗口(popout 子窗同样适用)。
      const win = e.currentTarget.ownerDocument.defaultView;
      // (元素的 blur 不冒泡,window 上的非捕获监听只收到窗口自身失焦)
      if (endQuickNavigateRef.current === null && win) {
        const end = (): void => {
          win.removeEventListener('blur', end);
          quickNavigateRef.current = null;
          endQuickNavigateRef.current = null;
        };
        win.addEventListener('blur', end);
        endQuickNavigateRef.current = end;
      }
      return;
    }
    // 修饰键须匹配 VSCode quickInputActions 的绑定,其余组合交给输入框原生处理(⇧↑ / ⇧PageUp 扩选、mac ⌥↑ 移到行首):
    // ↑↓ = 无修饰 / ⌃(withCtrlMod)+ mac ⌘ / ⌘⌥ / ⌘⌃ / ⌘⌥⌃(分隔符导航)、其它平台 Alt / Ctrl+Alt;PageUp / PageDown 带 Alt / Ctrl / (mac)⌘,
    // 都不含 Shift(其它平台也不含 Win / Super 键)。Enter 任意修饰都接受(quickInput.accept withShiftMod 等)。
    const mac = isMacRuntime();
    const arrow = e.key === 'ArrowDown' || e.key === 'ArrowUp';
    if (e.key !== 'Enter' && (e.shiftKey || (mac ? arrow && e.altKey && !e.metaKey : e.metaKey))) return;
    // mac ⌃N / ⌃P = 下 / 上一项(VSCode quickInput.next / previous 的 mac 副键;此前落到输入框,无事发生)
    const emacs = mac && e.ctrlKey && !e.metaKey && !e.altKey ? e.key.toLowerCase() : '';
    if (emacs === 'n' || emacs === 'p') {
      e.preventDefault();
      moveSelection(emacs === 'n' ? 1 : -1, count);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveSelection(1, count);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveSelection(-1, count);
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      // VSCode Quick Input:PageDown / PageUp 按可视行数翻页(先到可视区末 / 首行),不循环(list-page-nav)
      const el = scrollRef.current;
      if (!el || count === 0) return;
      e.preventDefault();
      const geometry = measurePageNavGeometry(el, el.querySelector<HTMLElement>('[role="listbox"]'), rowHeight);
      const target = pageNavTarget(e.key === 'PageDown' ? 1 : -1, selectedIndex, count, geometry);
      if (target !== selectedIndex) moveSelection(target - selectedIndex, count);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onEnter(selectedIndex, e);
    }
  };

  // 快速导航后松开组合里的修饰键 → 执行选中项(只一次;VSCode 之后清掉 quickNavigate)
  const onKeyUp = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    const mods = quickNavigateRef.current;
    if (mods === null || !releasedQuickNavigateKey(mods, e)) return;
    quickNavigateRef.current = null;
    endQuickNavigateRef.current?.();
    onEnter(selectedIndex, e);
  };

  return {
    scrollRef,
    virtualItems,
    comboboxProps: {
      // a11y(A15):combobox 模式须 role=combobox + aria-controls 指向 listbox +
      // aria-activedescendant 指向当前高亮 option,否则 SR 按上下键不知高亮哪条。
      role: 'combobox',
      // a11y(A100):弹层打开即可见(无结果也显示空态)→ aria-expanded 恒 true;按结果数设 false
      // 会与可见状态矛盾。无结果只移除 aria-activedescendant。
      'aria-expanded': true,
      // a11y(A101):listbox 只在有结果时渲染 → 仅有结果时设 aria-controls,否则引用悬空。
      'aria-controls': count > 0 ? `${idPrefix}-listbox` : undefined,
      // a11y(A111):校验 selectedIndex 不越界,避免结果变短时指向不存在的 option id。
      'aria-activedescendant':
        selectedIndex >= 0 && selectedIndex < count && activeOptionRendered
          ? `${idPrefix}-option-${selectedIndex}`
          : undefined,
      onKeyDown,
      onKeyUp,
    },
    listboxProps: {
      id: `${idPrefix}-listbox`,
      role: 'listbox',
      style: { height: rowVirtualizer.getTotalSize(), position: 'relative' },
    },
    getOptionProps: (row) => ({
      id: `${idPrefix}-option-${row.index}`,
      role: 'option',
      'aria-selected': row.index === selectedIndex,
      // 虚拟列表只挂载可视窗口内的 option,读屏按 DOM 数出的「第几项 / 共几项」是错的 → 显式给总数与序号
      //(VSCode listWidget ListAccessibilityProvider:aria-setsize = 列表长度、aria-posinset = index + 1)。
      'aria-setsize': count,
      'aria-posinset': row.index + 1,
      style: {
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: row.size,
        transform: `translateY(${row.start}px)`,
      },
    }),
  };
}
