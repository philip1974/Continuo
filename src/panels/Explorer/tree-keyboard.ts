// 文件树键盘操作(对齐 VSCode Explorer),挂在树容器的 keydown(冒泡阶段,晚于 headless-tree
// hotkeysCoreFeature 在同一容器上的原生监听 —— 方向键等焦点移动已由库完成,这里只补「选中跟随焦点」)。
//
// 为何不走 headless-tree 的 hotkeys 配置 / onPrimaryAction:
//   - 库在每次行单击(含 ⌘ / Shift 多选单击)都调 primaryAction,接 onPrimaryAction 会让多选单击打开
//     文件、目录单击双重切换展开;Enter 改在这里调同一个「打开」。
//   - 库按 pressedKeys 集合精确匹配组合键,而 macOS 在按住 ⌘ 时不派发其它键的 keyup → ⌘C 后 KeyC
//     永远留在集合里,之后的方向键都因键数不等而失配。mod 组合键在这里匹配(平台判定同全局命令热键),
//     并从库的 pressedKeys 里摘掉按住 ⌘ 时按下的键(同库对 input 内按键的处理)。
import type {
  HotkeysCoreDataRef,
  ItemInstance,
  SelectionDataRef,
  TreeInstance,
} from '@headless-tree/core';
import type { FileEntry } from '@/lib/fs/types';
import { isSameOrInsidePath, pathEquals } from '@/lib/path-cross';
import { dispatchContextMenuAt, isContextMenuKey } from '@/lib/context-menu-key';
import { matchesHotkey } from '@/plugins/command-palette/useCommandHotkeys';
import type { Platform } from '@/plugins/command-palette/format-hotkey';
import type { ContextMenuActions } from './ContextMenu';
import { dirname } from './path-utils';

export type TreeKeyCommand =
  | 'open'
  | 'trash'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'undo'
  | 'redo'
  | 'openToSide'
  | 'findInFolder'
  | 'selectAll'
  | 'find';

/** 剪切 / 复制 / 粘贴 / 重命名的树内键位(右键菜单右侧显示同一来源;树内键不经快捷键设置,不可改绑)。 */
export const TREE_KEY_HOTKEYS = { cut: 'mod+x', copy: 'mod+c', paste: 'mod+v', rename: 'f2' } as const;

/** 撤销 / 重做文件操作(VSCode explorer 同款):mod+Z 撤销;重做 mod+shift+Z,非 mac 另认 Ctrl+Y。 */
export const TREE_UNDO_HOTKEY = 'mod+z';
export const TREE_REDO_HOTKEY = 'mod+shift+z';

/** 在侧边打开(VSCode explorer.openToSide:mac ⌃Enter(WinCtrl),其它 Ctrl+Enter —— 两者都是物理 Ctrl)。 */
export const OPEN_TO_SIDE_HOTKEY = 'ctrl+enter';
/** 在文件夹中查找(VSCode filesExplorer.findInFolder:⇧⌥F,资源管理器聚焦且焦点项是文件夹)。 */
export const FIND_IN_FOLDER_HOTKEY = 'shift+alt+f';

/** 全选(VSCode list.selectAll:mac ⌘A,其它 Ctrl+A)。 */
export const TREE_SELECT_ALL_HOTKEY = 'mod+a';
/** 打开树内查找条(VSCode list.find:mac ⌥⌘F,其它 Ctrl+Alt+F)。 */
export const TREE_FIND_HOTKEY = 'mod+alt+f';

/** 移到废纸篓的主键位:mac ⌘⌫(另认 Delete),其它 Delete。 */
export function trashHotkey(platform: Platform): string {
  return platform === 'mac' ? 'cmd+backspace' : 'delete';
}

/**
 * VSCode Explorer 键位:Enter 打开(文件)/ 切换展开(目录);Delete 移到废纸篓(mac 另有 ⌘⌫);
 * mod+C / mod+X / mod+V 复制 / 剪切 / 粘贴(mod = mac ⌘、其它 Ctrl);mod+Z / mod+shift+Z(非 mac 另 Ctrl+Y)撤销 / 重做文件操作;
 * mod+A 全选;mod+alt+F 打开树内查找。
 */
export function matchTreeKeyCommand(e: KeyboardEvent, platform: Platform): TreeKeyCommand | null {
  if (matchesHotkey('enter', e, platform)) return 'open';
  if (matchesHotkey(OPEN_TO_SIDE_HOTKEY, e, platform)) return 'openToSide';
  if (matchesHotkey(FIND_IN_FOLDER_HOTKEY, e, platform)) return 'findInFolder';
  if (matchesHotkey('delete', e, platform)) return 'trash';
  if (matchesHotkey(trashHotkey(platform), e, platform)) return 'trash';
  if (matchesHotkey(TREE_KEY_HOTKEYS.copy, e, platform)) return 'copy';
  if (matchesHotkey(TREE_KEY_HOTKEYS.cut, e, platform)) return 'cut';
  if (matchesHotkey(TREE_KEY_HOTKEYS.paste, e, platform)) return 'paste';
  if (matchesHotkey(TREE_UNDO_HOTKEY, e, platform)) return 'undo';
  if (matchesHotkey(TREE_REDO_HOTKEY, e, platform)) return 'redo';
  if (platform !== 'mac' && matchesHotkey('ctrl+y', e, platform)) return 'redo';
  if (matchesHotkey(TREE_SELECT_ALL_HOTKEY, e, platform)) return 'selectAll';
  if (matchesHotkey(TREE_FIND_HOTKEY, e, platform)) return 'find';
  return null;
}

/** 键入跳转的前缀缓冲:停顿超过此时长后重新开始(VSCode 列表 type navigation 同量级)。 */
export const TYPE_AHEAD_RESET_MS = 800;

/**
 * 在 names 中找名称以 query 开头(不分大小写)的项,从 fromIndex + delta 起环绕查找;无匹配返回 -1。
 * Ported from microsoft/vscode `src/vs/base/browser/ui/list/listWidget.ts` TypeNavigationController.onInput:
 * 本轮键入的首字符 delta = 1(从焦点项的下一项找起),之后 delta = 0(从当前焦点项起按完整前缀匹配,当前项仍匹配就留在原地)。
 * 无同字母循环:键入 bb 找名称以 bb 开头的项。
 */
export function findTypeAheadIndex(
  names: readonly string[],
  fromIndex: number,
  query: string,
  delta: 0 | 1 = 0,
): number {
  const n = names.length;
  if (n === 0 || query.length === 0) return -1;
  // NFC:磁盘上 NFD 的名字(如 é = e + 组合重音)与键入的 NFC 字符对得上(VSCode macOS 上文件名读出即 NFC)。
  const prefix = query.normalize('NFC').toLowerCase();
  for (let k = 0; k < n; k++) {
    const i = (fromIndex + k + delta) % n;
    if (names[i]!.normalize('NFC').toLowerCase().startsWith(prefix)) return i;
  }
  return -1;
}

export interface TypeAheadState {
  query: string;
  at: number;
}

export interface TreeKeyContext {
  readonly tree: TreeInstance<FileEntry>;
  /** 实际渲染的行(隐藏文件过滤后);键入跳转只在其中找。 */
  readonly items: readonly ItemInstance<FileEntry>[];
  readonly actions: Pick<ContextMenuActions, 'onTrash' | 'onCopy' | 'onCut' | 'onPaste' | 'onOpenToSide' | 'onFindInFolder'>;
  /** 打开文件(与单击同一入口)。 */
  readonly openFile: (path: string) => void;
  /**
   * Enter 打开多个文件(多选,VSCode openEditors:依次常驻打开,第一个成为活动编辑器并获焦)。未提供则只打开第一个。
   */
  readonly openFiles?: (paths: readonly string[]) => void;
  readonly rootPath: string;
  readonly platform: Platform;
  /**
   * 撤销 / 重做文件操作(见 file-undo.ts);未提供则不处理这两个键。返回 false = 没有可撤销 / 重做的文件操作:不处理该键,交给活动编辑器
   *(VSCode 资源管理器的 undo 实现只在 canUndo 时处理,见 menu-commands trackUndoRedoKey)。
   */
  readonly onUndo?: () => boolean | void;
  readonly onRedo?: () => boolean | void;
  /** 键入跳转缓冲(调用方持有的可变对象)。 */
  readonly typeAhead: TypeAheadState;
  readonly now?: () => number;
  /**
   * PageDown / PageUp(VSCode list.focusPageDown / focusPageUp):调用方按可视区计算落点、必要时滚动,并把焦点移过去(选中不变)。
   * 未提供则不处理这两个键。
   */
  readonly onPage?: (direction: 1 | -1) => void;
  /** 空格预览打开文件、焦点留在树里(VSCode filesExplorer.openFilePreserveFocus);未提供则空格只用于键入跳转。 */
  readonly previewFile?: (path: string) => void;
  /** mod+alt+F 打开树内查找条(VSCode list.find);未提供则不处理。 */
  readonly onFind?: () => void;
  /** Esc 取消剪切(VSCode filesExplorer.cancelCut):有剪切项时清掉并返回 true,否则返回 false。未提供则 Esc 只清选中。 */
  readonly cancelCut?: () => boolean;
}

/** 翻页计算用的列表视图:各行高度(下标同虚拟列表的行)、滚动位置、可视高度;不可聚焦的行(读取失败行)跳过。 */
export interface PageView {
  readonly sizes: readonly number[];
  readonly scrollTop: number;
  readonly viewportHeight: number;
  readonly isFocusable: (index: number) => boolean;
}

export interface PageTarget {
  readonly index: number;
  readonly scrollTop: number;
}

/**
 * PageDown / PageUp 的焦点落点与滚动位置,照 VSCode listWidget focusNextPage / focusPreviousPage:
 * - PageDown:焦点不在可视区末行(且在它之上 / 无焦点)→ 移到可视区末行;已在末行(或在可视区之下)→ 向下滚一整页,
 *   再移到新一页的末行。PageUp 对称(首个完整可见行,向上滚一整页)。
 * - 落点是不可聚焦行时就近找可聚焦行(PageDown 向上找、PageUp 向下找,不越过焦点:焦点在可视区里或之上 / 之下时);
 *   找不到 → 按「已在末行」继续翻页,直到找到或滚不动(VSCode 此时落到不可聚焦行 —— 如查找命中 > 1 时不命中的行;这里不落,
 *   翻页免得卡住或往回跳)。滚不动且无新落点 → null(不动)。
 */
export function pageFocusTarget(view: PageView, focused: number | undefined, direction: 1 | -1): PageTarget | null {
  const { sizes, viewportHeight: height, isFocusable } = view;
  const count = sizes.length;
  if (count === 0) return null;
  const starts = new Array<number>(count);
  let total = 0;
  for (let i = 0; i < count; i++) {
    starts[i] = total;
    total += sizes[i]!;
  }
  const maxTop = Math.max(0, total - height);
  // VSCode rangeMap.indexAt:position 所在行;超出末尾 → count
  const indexAt = (pos: number): number => {
    if (pos >= total) return count;
    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  // 就近找可聚焦行时不越过的界(不含):翻页方向上焦点之后才算新落点
  let bound: number | undefined;
  const findFocusable = (from: number, step: 1 | -1): number => {
    for (let i = from; i >= 0 && i < count; i += step) {
      if (bound !== undefined && (step === -1 ? i <= bound : i >= bound)) return -1;
      if (isFocusable(i)) return i;
    }
    return -1;
  };
  let top = Math.min(Math.max(0, view.scrollTop), maxTop);
  let f = focused;
  // VSCode 滚一页后清空焦点再递归一次;这里没有可聚焦的落点时一直翻到找到或滚不动
  for (;;) {
    if (direction === 1) {
      let last = indexAt(top + height);
      last = last === 0 ? 0 : Math.min(last - 1, count - 1);
      if (f !== undefined && f <= last) bound = f;
      if (f !== last && (f === undefined || last > f)) {
        const good = findFocusable(last, -1);
        if (good >= 0 && good !== f) return { index: good, scrollTop: top };
        // (bound, last] 已确认没有落点:下一页只扫新进入视口的行(否则每页重扫前面几页,整体 O(N²))
        bound = last;
      }
      const next = Math.min(top + height, maxTop);
      if (next === top) return null;
      top = next;
    } else {
      const first = top === 0 ? indexAt(0) : Math.min(indexAt(top - 1) + 1, count - 1);
      if (f !== undefined && f >= first) bound = f;
      if (f !== first && (f === undefined || f >= first)) {
        const good = findFocusable(first, 1);
        if (good >= 0 && good !== f) return { index: good, scrollTop: top };
        bound = first;
      }
      const next = Math.max(0, top - height);
      if (next === top) return null;
      top = next;
    }
    f = undefined;
  }
}

/**
 * 第 index 行是否完整落在可视区内(Ported from microsoft/vscode `src/vs/base/browser/ui/list/listWidget.ts`
 * List.getRelativeTop 的判定:行顶在 scrollTop 之上或行底超出可视区底 → 不完整可见)。
 * 资源管理器 selectResource(`explorerView.ts`)只在不完整可见时 reveal(item, 0.5) 居中,已完整可见不滚动。
 */
export function isRowFullyVisible(
  sizes: readonly number[],
  index: number,
  scrollTop: number,
  viewportHeight: number,
): boolean {
  let top = 0;
  for (let i = 0; i < index; i++) top += sizes[i]!;
  return top >= scrollTop && top + sizes[index]! <= scrollTop + viewportHeight;
}

const NAVIGATION_KEYS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
]);
const MODIFIER_KEYS: ReadonlySet<string> = new Set(['Meta', 'Control', 'Shift', 'Alt']);

/**
 * 树对焦点项执行动作的无 ⌘ / Ctrl / Alt 按键(e.key;Shift 不论):headless-tree 在树容器上原生监听的
 * hotkeysCore / selection / renaming(方向键与 Shift+方向键、Home、End、F2、Enter)+ 本文件的 Enter / Delete
 * 与键入跳转里的空格。树内非行元素(读取失败行的「重试」)只截这些,其余(F5 等用户自绑的单键全局命令)照常冒泡。
 */
export const TREE_ITEM_PLAIN_KEYS: ReadonlySet<string> = new Set([
  ...NAVIGATION_KEYS,
  'Enter',
  'F2',
  'Delete',
  ' ',
]);

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/**
 * 树里非行元素上的按键(如子目录读取失败行里的「重试」按钮):树命令只作用于来自行本身(或树容器)的按键 ——
 * 否则焦点在「重试」上按 Enter 会收起焦点所在的失败目录、按 Delete 会删除它。
 */
function isNonItemTarget(target: EventTarget | null): boolean {
  // 鸭子类型而非 instanceof Element:popout 窗口里的元素属于另一个 realm
  const el = target as Element | null;
  if (!el || typeof el.closest !== 'function' || el.getAttribute('role') === 'tree') return false;
  return el.closest('[role="treeitem"]') === null;
}

/** 资源管理器文件树容器的标记属性(isExplorerTreeFocused 据此认树)。 */
export const EXPLORER_FILE_TREE_ATTR = 'data-explorer-file-tree';

/**
 * 文档焦点是否在资源管理器文件树的行(或树容器)上 —— 树内 ⌘Z 撤销文件操作的同一条件(VSCode explorerService.hasViewFocus):
 * 改名 / 新建输入框、子目录读取失败行里的按钮等不算。应用菜单「编辑 → 撤销 / 重做」据此分派。
 */
export function isExplorerTreeFocused(doc: Document): boolean {
  const el = doc.activeElement;
  if (!el || typeof el.closest !== 'function' || el.closest(`[${EXPLORER_FILE_TREE_ATTR}]`) === null) return false;
  return !isEditableTarget(el) && !isNonItemTarget(el);
}

/** 把 Shift+单击范围选的锚点设到 id(选中不变)。 */
function setSelectionAnchor(tree: TreeInstance<FileEntry>, id: string): void {
  tree.getDataRef<SelectionDataRef>().current.selectUpToAnchorId = id;
}

/** 只选中 id 这一项,并把 Shift 扩选的锚点设到它。 */
export function selectOnly(tree: TreeInstance<FileEntry>, id: string): void {
  tree.setSelectedItems([id]);
  // Shift+单击 / Shift+方向键的范围起点也跟到这里(同库单击的锚点语义)
  setSelectionAnchor(tree, id);
}

/**
 * Shift+单击范围选之前修正锚点(Ported from microsoft/vscode `src/vs/base/browser/ui/list/listWidget.ts`
 * MouseController.changeSelection,MIT:没有锚点 → 用焦点,没有焦点 → 用被点行):锚点不在显示中的行(被外部删除、所在目录被折叠、
 * 被筛掉 —— VSCode 的列表此时已把它移出锚点)→ 改用焦点项,焦点项也不在显示中就用被点行。不依赖「消失」检测是否完整。
 */
export function repairSelectionAnchor(
  tree: TreeInstance<FileEntry>,
  isShown: (id: string) => boolean,
  clickedId: string,
): void {
  const selection = tree.getDataRef<SelectionDataRef>().current;
  const anchor = selection.selectUpToAnchorId;
  if (anchor != null && isShown(anchor)) return;
  const focused = tree.getState().focusedItem;
  selection.selectUpToAnchorId = focused != null && isShown(focused) ? focused : clickedId;
}

/**
 * Shift+单击(含 ⌘⇧ 单击)后的选中集(Ported from microsoft/vscode `src/vs/base/browser/ui/list/listWidget.ts`
 * MouseController.changeSelection 的范围分支与 getContiguousRangeContaining,MIT):锚点到被点行的范围,并上原选中里
 * 「锚点所在连续段」以外的已选项 —— 连续段 = 原选中 ∪ {锚点} 里含锚点、下标相连的一段(VSCode
 * `disjunction(rangeSelection, relativeComplement(selection, contiguousRange))`;其 relativeComplement 在原选中耗尽后会补上
 * 连续段的剩余项,那只可能是不在原选中的锚点本身,已在范围里,结果相同)。
 * ids:显示中的行(下标即 VSCode 列表下标),不可选的行(读取失败行)为 null;不在其中的已选项丢弃(VSCode 列表只含显示中的节点)。
 * 锚点不在显示中的行时调用方先 repairSelectionAnchor;仍找不到则以被点行为锚点。结果按显示顺序。
 */
export function rangeSelectionOnClick(
  ids: readonly (string | null)[],
  selection: readonly string[],
  anchorId: string,
  clickedId: string,
): string[] {
  const indexOf = new Map<string, number>();
  ids.forEach((id, i) => {
    if (id !== null) indexOf.set(id, i);
  });
  const focus = indexOf.get(clickedId);
  if (focus === undefined) return [...selection];
  const anchor = indexOf.get(anchorId) ?? focus;
  const selected = new Set<number>();
  for (const id of selection) {
    const i = indexOf.get(id);
    if (i !== undefined) selected.add(i);
  }
  let lo = anchor;
  let hi = anchor;
  while (selected.has(lo - 1)) lo--;
  while (selected.has(hi + 1)) hi++;
  const min = Math.min(anchor, focus);
  const max = Math.max(anchor, focus);
  const result: string[] = [];
  ids.forEach((id, i) => {
    if (id !== null && ((i >= min && i <= max) || (selected.has(i) && (i < lo || i > hi)))) result.push(id);
  });
  return result;
}

/**
 * ⇧↑ / ⇧↓ 把焦点从 previous 移到 focus 后的选中集(Ported from microsoft/vscode `src/vs/workbench/browser/actions/listCommands.ts`
 * expandMultiSelection 的树分支,MIT;含 microsoft/vscode#352020):原焦点未选中(↓ 把焦点移出了选区)→ 以它为起点开新选区
 * [previous, focus];新焦点已选中 → 取消原焦点(收缩);否则加选新焦点。树里每个焦点项都可选(读取失败行不是树项),不需要
 * VSCode 的 isSelectable 判断。
 */
export function expandMultiSelection(
  selection: readonly string[],
  previous: string | null | undefined,
  focus: string,
): string[] {
  if (previous != null && !selection.includes(previous)) return previous === focus ? [focus] : [previous, focus];
  if (selection.includes(focus)) return selection.filter((id) => id !== previous);
  return [...selection, focus];
}

/** 焦点从当前焦点项移到 target,并按 expandMultiSelection 更新选中(⇧↑ / ⇧↓;普通模式与查找筛选模式共用)。 */
export function expandSelectionTo(tree: TreeInstance<FileEntry>, target: ItemInstance<FileEntry>): void {
  const previous = tree.getState().focusedItem;
  const selection = tree.getState().selectedItems ?? [];
  target.setFocused();
  tree.setSelectedItems(expandMultiSelection(selection, previous, target.getId()));
  tree.updateDomFocus();
}

/**
 * 指针事件落在行内的可编辑元素(重命名输入框)或按钮上:树不处理(不改焦点 / 选中 / 锚点 / 折叠,不打开)。
 * 同 VSCode listWidget MouseController.onViewPointer / onDoubleClick / onContextMenu(isEditableElement)与
 * abstractTree TreeNodeListMouseController.onViewPointer(isButton)。
 */
export function isRowControlTarget(target: EventTarget | null): boolean {
  if (isEditableTarget(target)) return true;
  const el = target as Element | null;
  return !!el && typeof el.closest === 'function' && el.closest('button') !== null;
}

/**
 * 指针事件落在树滚动容器 `container` 里没有行 / 行内控件的地方(行下方空白;VSCode listWidget onViewPointer 无行)。
 * 只看容器内:容器的祖先(侧栏 `<aside role="none">`)不算;不在容器 DOM 里的目标(经 React 树从 portal 冒泡上来的右键菜单项)不算空白。
 */
export function isBlankTreeAreaTarget(target: EventTarget | null, container: Element): boolean {
  const el = target as Element | null;
  if (el === null || typeof el.closest !== 'function' || !container.contains(el)) return false;
  const hit = el.closest('[role="treeitem"], [role="none"], button, input');
  return hit === null || !container.contains(hit);
}

/**
 * 只把焦点移到 item(选中、锚点不变),并把 DOM 焦点移到该行(滚动到可见)。键入跳转用(VSCode TypeNavigationController 只 setFocus)。
 */
export function focusOnly(tree: TreeInstance<FileEntry>, item: ItemInstance<FileEntry>): void {
  item.setFocused();
  tree.updateDomFocus();
}

/**
 * 焦点与 Shift+单击的锚点移到 item(选中不变),并把 DOM 焦点移到该行。资源管理器的键盘导航(↑ / ↓ / Home / End / PageUp /
 * PageDown、← 到父项、→ 到第一个子项)同 VSCode listCommands navigate():explorer 不开 selectionNavigation,updateFocus 只改焦点,
 * 随后 setAnchor(新焦点)。
 */
export function focusAndAnchor(tree: TreeInstance<FileEntry>, item: ItemInstance<FileEntry>): void {
  item.setFocused();
  setSelectionAnchor(tree, item.getId());
  tree.updateDomFocus();
}

/** 焦点 + 选中都移到 item,并把 DOM 焦点移到该行(滚动到可见)。 */
export function focusAndSelect(tree: TreeInstance<FileEntry>, item: ItemInstance<FileEntry>): void {
  item.setFocused();
  selectOnly(tree, item.getId());
  tree.updateDomFocus();
}

/**
 * 把 DOM 焦点移到 item 的行(item 应已是树焦点项):行已渲染 → 当场聚焦;未渲染(虚拟窗口外)→ 交给库 updateDomFocus 滚到它再聚焦。
 * 用于异步结果(改名 / 刷新)到达后的定位:库的 updateDomFocus 在定时器里轮询(首次检查在 20ms 后)、找到行就无条件聚焦,
 * 这期间用户点进编辑器的焦点会被抢回树(随后 ⌘Z 撤销的是文件操作)。
 */
export function focusItemElement(tree: TreeInstance<FileEntry>, item: ItemInstance<FileEntry>): void {
  const el = item.getElement();
  if (el) el.focus();
  else tree.updateDomFocus();
}

/** 删除后焦点落点(VSCode:下一项,没有则上一项),跳过被删项及其子孙。 */
export function neighborAfterRemoval(
  items: readonly ItemInstance<FileEntry>[],
  fromIndex: number,
  removed: readonly string[],
): ItemInstance<FileEntry> | undefined {
  const gone = (id: string): boolean => removed.some((p) => isSameOrInsidePath(p, id));
  for (let i = fromIndex + 1; i < items.length; i++) if (!gone(items[i]!.getId())) return items[i];
  for (let i = fromIndex - 1; i >= 0; i--) if (!gone(items[i]!.getId())) return items[i];
  return undefined;
}

/**
 * 焦点项不再显示(折叠了它的祖先 / 「折叠全部」/ 外部删除 / 关掉显示隐藏文件)时焦点的去处:最近的仍显示的祖先目录;
 * 没有(在根下)→ 它原来下标处的行(越界取末行),该行不可聚焦(读取失败行)则就近找。ids:各行的 id,不可聚焦行为 null。
 * 无可聚焦行 → -1。
 */
export function focusFallbackIndex(
  ids: readonly (string | null)[],
  goneId: string,
  lastIndex: number,
  rootPath: string,
): number {
  const at = new Map<string, number>();
  ids.forEach((id, i) => {
    if (id !== null) at.set(id, i);
  });
  for (let p = dirname(goneId); isSameOrInsidePath(rootPath, p) && !pathEquals(p, rootPath); ) {
    const i = at.get(p);
    if (i !== undefined) return i;
    const parent = dirname(p);
    if (parent === p) break;
    p = parent;
  }
  const from = Math.min(Math.max(0, lastIndex), ids.length - 1);
  for (let i = from; i < ids.length; i++) if (ids[i] !== null) return i;
  for (let i = from - 1; i >= 0; i--) if (ids[i] !== null) return i;
  return -1;
}

/**
 * ids 中已从树里消失的项(外部删除 / 改名后父目录刷新;VSCode abstractTree Trait.onDidModelSplice 把删除的节点移出选中与焦点):
 * 自下而上看各级父目录已加载的子项列表,某一级不含该路径即已消失(其子孙随之消失)。某级父目录未加载 / 正在重新读取
 *(列表缺失)→ 这一级无法判断,接着看上一级。
 */
export function goneTreeIds(
  ids: readonly string[],
  childrenIds: Readonly<Record<string, readonly string[] | undefined>>,
  rootPath: string,
): Set<string> {
  const gone = new Set<string>();
  const sets = new Map<string, ReadonlySet<string> | null>();
  const childrenOf = (dir: string): ReadonlySet<string> | null => {
    let s = sets.get(dir);
    if (s === undefined) {
      const list = childrenIds[dir];
      s = list === undefined ? null : new Set(list);
      sets.set(dir, s);
    }
    return s;
  };
  for (const id of ids) {
    for (let p = id; isSameOrInsidePath(rootPath, p) && !pathEquals(p, rootPath); ) {
      const parent = dirname(p);
      if (parent === p) break;
      const children = childrenOf(parent);
      if (children !== null && !children.has(p)) {
        gone.add(id);
        break;
      }
      p = parent;
    }
  }
  return gone;
}

/**
 * 树的焦点项,须是实际渲染的行:不在其中(如被过滤的隐藏文件、刷新途中已不显示的项)时视为无焦点项,不对它执行
 * 任何命令 —— 否则 Delete 会删掉用户看不见的项。
 */
function renderedFocusedItem(
  tree: TreeInstance<FileEntry>,
  items: readonly ItemInstance<FileEntry>[],
): ItemInstance<FileEntry> | undefined {
  const rawFocused = items.length > 0 ? tree.getFocusedItem() : undefined;
  const focusedId = rawFocused?.getId();
  return rawFocused && items.some((it) => it.getId() === focusedId) ? rawFocused : undefined;
}

/**
 * 键盘 / 命令动作的目标(VSCode explorerView getContext(respectMultiSelection = true),删除 / 剪切 / 复制 / 打开 / 复制路径等):
 * 选中多于一项 → 全部选中项(不论焦点项在不在其中:⌘ 单击取消选中后焦点留在刚取消的项上,动作仍作用于选中集);
 * 否则焦点项本身;无焦点项 → 选中项。右键菜单另按右键项判断(getContextActionTargets,VSCode getActionsContext)。
 * 选中集合与实际渲染的行取交集(防御:关掉「显示隐藏文件」时 FolderTree 已修剪选中,这里再挡一次)——看不见的项不被删除 /
 * 剪切 / 复制。focused 缺省 = 渲染中的焦点项。
 */
export function focusedActionTargets(
  tree: TreeInstance<FileEntry>,
  items: readonly ItemInstance<FileEntry>[],
  focused: ItemInstance<FileEntry> | undefined = renderedFocusedItem(tree, items),
): string[] {
  const rendered = new Set<string>();
  for (const it of items) rendered.add(it.getId());
  const selected: string[] = [];
  for (const id of tree.getState().selectedItems ?? []) if (rendered.has(id)) selected.push(id);
  if (selected.length > 1 || !focused) return selected;
  return [focused.getId()];
}

/**
 * 以树焦点项为准的目标目录(VSCode Explorer 粘贴 / 新建文件 / 新建文件夹):目录 → 自身;文件 → 所在目录;
 * 无(渲染中的)焦点项 → 工作区根。
 */
export function focusedTargetDir(
  tree: TreeInstance<FileEntry>,
  items: readonly ItemInstance<FileEntry>[],
  rootPath: string,
): string {
  const focused = renderedFocusedItem(tree, items);
  if (!focused) return rootPath;
  return focused.isFolder() ? focused.getId() : dirname(focused.getId());
}

/*---------------------------------------------------------------------------------------------
 *  Ported from microsoft/vscode src/vs/workbench/browser/actions/listCommands.ts(list.selectAll 的树分支)
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/
/**
 * 全选的目标(VSCode list.selectAll):范围 = 起点项的父目录 —— 起点取焦点项(它不在选中里时),否则第一个选中项;
 * 都没有 → 整棵树。选中范围内所有显示中的项(已展开目录的子孙,即 items 里位于范围之下的行);范围不是根、且原选中数
 * 已等于范围内的项数(再按一次)→ 把范围目录本身也加进来,下一次就以它的父目录为范围,逐级扩大。
 * items:实际渲染的行(隐藏文件 / 查找过滤之外的不选)。
 */
export function selectAllTargets(
  items: readonly ItemInstance<FileEntry>[],
  focusedId: string | undefined,
  selected: readonly string[],
  rootPath: string,
): string[] {
  const rendered = new Set<string>();
  for (const it of items) rendered.add(it.getId());
  const selection = selected.filter((id) => rendered.has(id));
  let start: string | undefined;
  if (focusedId !== undefined && (selection.length === 0 || !selection.includes(focusedId))) start = focusedId;
  if (start === undefined && selection.length > 0) start = selection[0];
  const scope = start === undefined ? rootPath : dirname(start);
  const atRoot = pathEquals(scope, rootPath) || !isSameOrInsidePath(rootPath, scope);
  const next: string[] = [];
  for (const it of items) {
    const id = it.getId();
    if (atRoot || (!pathEquals(id, scope) && isSameOrInsidePath(scope, id))) next.push(id);
  }
  if (!atRoot && selection.length === next.length) next.unshift(scope);
  return next;
}

/**
 * 处理树容器上的 keydown。返回是否消费了该键(已 preventDefault + stopPropagation)。
 * 输入框(重命名)内的按键、重命名进行中一律不处理。
 */
export function handleTreeKeyDown(e: KeyboardEvent, ctx: TreeKeyContext): boolean {
  const { tree, items } = ctx;
  if (isEditableTarget(e.target) || isNonItemTarget(e.target) || tree.isRenamingItem()) return false;

  // macOS 按住 ⌘ 时其它键不派发 keyup:从库的按键集合里摘掉,否则之后的方向键全部失配。
  if (e.metaKey && !MODIFIER_KEYS.has(e.key)) {
    tree.getDataRef<HotkeysCoreDataRef>().current.pressedKeys?.delete(e.code || e.key);
  }

  const rawFocused = items.length > 0 ? tree.getFocusedItem() : undefined;
  const focused = renderedFocusedItem(tree, items);

  // Shift+F10 / 菜单键(VSCode 列表同):在焦点行左下角打开该行的右键菜单 —— 行的 contextmenu 处理与鼠标右键同一路径
  //(多选时焦点行在选中集内 → 作用于选中集)。焦点行不在 DOM(虚拟列表滚出)或无焦点行 → 在按键目标(树容器)处打开空白菜单。
  // 菜单关闭后 Radix 把焦点还给打开前的焦点元素(即该行)。
  if (isContextMenuKey(e)) {
    const el = focused?.getElement() ?? (e.target as HTMLElement | null);
    if (!el || typeof el.dispatchEvent !== 'function') return false;
    e.preventDefault();
    e.stopPropagation();
    dispatchContextMenuAt(el);
    return true;
  }

  // Esc(无修饰键;查找条打开时由调用方先关查找条):有剪切项 → 取消剪切(VSCode filesExplorer.cancelCut,权重高于 list.clear);
  // 否则清除选中与锚点(list.clear,资源管理器无 selectionNavigation)。单选时 VSCode 还清焦点 —— headless-tree 没有「无焦点」
  // 状态(清空即把首项当焦点),焦点留在原处。没有可清的就不截住。
  if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
    if (!ctx.cancelCut?.()) {
      if ((tree.getState().selectedItems ?? []).length === 0) return false;
      tree.setSelectedItems([]);
      tree.getDataRef<SelectionDataRef>().current.selectUpToAnchorId = null;
    }
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  const command = matchTreeKeyCommand(e, ctx.platform);
  if (command !== null) {
    const consume = (): true => {
      e.preventDefault();
      e.stopPropagation();
      return true;
    };
    // 撤销 / 重做不依赖焦点项(作用于本工作区的文件操作栈)
    if (command === 'undo' || command === 'redo') {
      const run = command === 'undo' ? ctx.onUndo : ctx.onRedo;
      if (!run || run() === false) return false;
      return consume();
    }
    if (command === 'find') {
      if (!ctx.onFind) return false;
      ctx.onFind();
      return consume();
    }
    if (command === 'selectAll') {
      // 截住浏览器默认的全选页面文字;mac 上库预设的 ⌃A 已在 tree-config 关掉
      tree.setSelectedItems(selectAllTargets(items, focused?.getId(), tree.getState().selectedItems ?? [], ctx.rootPath));
      return consume();
    }
    if (rawFocused && !focused) return false;
    if (command === 'paste') {
      ctx.actions.onPaste(focusedTargetDir(tree, items, ctx.rootPath), focused !== undefined && focused !== null && !focused.isFolder());
      return consume();
    }
    if (!focused) return false;
    const targets = focusedActionTargets(tree, items, focused);
    if (command === 'open') {
      if (focused.isFolder()) {
        // VSCode:焦点是文件夹时 Enter = list.select(选中焦点项)+ 切换展开
        selectOnly(tree, focused.getId());
        if (focused.isExpanded()) focused.collapse();
        else focused.expand();
        return consume();
      }
      // VSCode explorer.openAndPassFocus:打开 getContext(true) 里的全部文件(多选 → 整个选中集),不改选中;文件夹不打开
      const folders = new Set<string>();
      for (const it of items) if (it.isFolder()) folders.add(it.getId());
      const files = targets.filter((p) => !folders.has(p));
      if (files.length > 1 && ctx.openFiles) ctx.openFiles(files);
      else if (files.length > 0) ctx.openFile(files[0]!);
      return consume();
    }
    if (command === 'openToSide') {
      // VSCode:资源管理器聚焦即可(焦点项是文件夹也认,目标里的文件夹不打开;全是文件夹 → 无动作)
      if (!ctx.actions.onOpenToSide) return false;
      ctx.actions.onOpenToSide(targets);
      return consume();
    }
    if (command === 'findInFolder') {
      // VSCode when: ExplorerFolderContext —— 焦点项是文件夹才响应,否则按键照常交给别处
      if (!ctx.actions.onFindInFolder || !focused.isFolder()) return false;
      ctx.actions.onFindInFolder(targets);
      return consume();
    }
    if (command === 'copy') ctx.actions.onCopy(targets);
    else if (command === 'cut') ctx.actions.onCut(targets);
    else {
      // 按住 Delete 的自动重复不连删(第一次按下已发起删除 / 确认)
      if (e.repeat) return consume();
      // 焦点项随之删除 → 落到下一项(没有则上一项);焦点项不在删除目标里(⌘ 单击取消选中后)→ 留在原处
      const focusedId = focused.getId();
      const index = items.findIndex((it) => it.getId() === focusedId);
      const next = targets.some((p) => isSameOrInsidePath(p, focusedId))
        ? neighborAfterRemoval(items, index, targets)
        : focused;
      // 焦点落点在确认后才移(取消删除则焦点 / 选中不动)
      ctx.actions.onTrash(targets, () => {
        if (next) focusAndSelect(tree, next);
      });
    }
    return consume();
  }

  const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
  // PageDown / PageUp(VSCode list.focusPageDown / focusPageUp,只绑无修饰键;Shift+PageDown 在 VSCode 也无绑定 → 不处理)
  if ((e.key === 'PageDown' || e.key === 'PageUp') && plain && !e.shiftKey) {
    if (!ctx.onPage || tree.getState().dnd) return false;
    e.preventDefault(); // 不让浏览器再滚一次滚动容器
    e.stopPropagation();
    ctx.onPage(e.key === 'PageDown' ? 1 : -1);
    return true;
  }
  // 焦点移动已由 headless-tree 在同一 keydown 的更早监听里完成;选中不跟随(VSCode explorer 无 selectionNavigation,
  // listCommands updateFocus 只改焦点;Shift 扩选见 tree-config,expandMultiSelection 不动锚点)。↑ / ↓ / Home / End 之后锚点
  // 设到新焦点(VSCode navigate() 的 setAnchor;到头没动也设);← / → 只在移到父项 / 子项时设(tree-config collapseOrUp / expandOrDown)。
  if (NAVIGATION_KEYS.has(e.key)) {
    const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home' || e.key === 'End';
    if (vertical && plain && !e.shiftKey && focused && !tree.getState().dnd) setSelectionAnchor(tree, focused.getId());
    return false;
  }

  // 键入跳转:可打印单字符、无 Ctrl / ⌘ / Alt。空格不算(VSCode mightProducePrintableCharacter 不含空格):键入中途的空格
  // 也照常预览打开 / 切换展开,键入缓冲不清。
  if (!plain || e.key.length !== 1 || items.length === 0) return false;
  const ta = ctx.typeAhead;
  const t = (ctx.now ?? Date.now)();
  if (t - ta.at > TYPE_AHEAD_RESET_MS) ta.query = '';
  if (e.key === ' ') {
    // 空格(VSCode):文件 → 预览打开、焦点留在树里(filesExplorer.openFilePreserveFocus);
    // 目录 → 切换展开(list.toggleExpand)。都截住默认的滚动。Shift+空格不处理。
    if (e.shiftKey || !focused || (rawFocused && !focused)) return false;
    if (focused.isFolder()) {
      if (focused.isExpanded()) focused.collapse();
      else focused.expand();
    } else {
      if (!ctx.previewFile) return false;
      ctx.previewFile(focused.getId());
    }
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  // 首字符(缓冲为空,VSCode Idle)从焦点项的下一项找起,之后从当前焦点项起
  const delta = ta.query === '' ? 1 : 0;
  ta.query += e.key;
  ta.at = t;
  const fromId = focused?.getId();
  const fromIndex = Math.max(
    0,
    items.findIndex((it) => it.getId() === fromId),
  );
  const names = items.map((it) => it.getItemData().name);
  const index = findTypeAheadIndex(names, fromIndex, ta.query, delta);
  e.preventDefault();
  e.stopPropagation();
  // VSCode TypeNavigationController 只 setFocus
  if (index >= 0) focusOnly(tree, items[index]!);
  return true;
}
