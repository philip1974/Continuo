import * as Menu from '@radix-ui/react-context-menu';
import { useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MenuItem, type MenuItemVariant } from '@/design';
import { ExplorerVisibleContext } from './visibility';
import { createMenuFocusRestore, type MenuFocusRestore } from './menu-close-focus';
import type { FileEntry } from '@/lib/fs/types';
import { osVariantKey, useT } from '@/i18n';
import { CONTEXT_MENU_CONTENT_CLASS_NAME, focusContextMenuTargetIfLost, useDismissContextMenu } from '@/lib/menu-surface';
import { useLongPressContextMenu } from '@/lib/long-press-context-menu';
import {
  filterVisible,
  isExplorerContextMenuItemVisible,
  type ExplorerContextMenuItemSpec,
  type ExplorerContextMenuItemContext,
} from '@/plugins/registries/ExplorerContextMenuRegistry';
import { runContributedAction } from '@/lib/run-contributed-action';
import { coApp } from '@/plugins/co-app';
import { PluginRenderBoundary } from '@/plugins/PluginRenderBoundary';
import { groupKeepingOrder } from '@/lib/group-keeping-order';
import { isSortedBy } from '@/lib/is-sorted-by';
import { commandHotkeyText, hotkeyText } from '@/lib/hotkey-label';
import { COPY_FILE_PATH_COMMAND_ID, COPY_RELATIVE_FILE_PATH_COMMAND_ID } from './explorer-requests';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';
import { FIND_IN_FOLDER_HOTKEY, OPEN_TO_SIDE_HOTKEY, TREE_KEY_HOTKEYS, trashHotkey } from './tree-keyboard';

export interface ContextMenuActions {
  onRename: (path: string) => void;
  onNewFile: (parentDir: string) => void;
  onNewDir: (parentDir: string) => void;
  /** 复制绝对路径到剪贴板. 多选时 \n 拼接. */
  onCopyPath: (paths: string[]) => void;
  /** 复制相对 rootPath 的路径到剪贴板. 多选时 \n 拼接. */
  onCopyRelativePath: (paths: string[]) => void;
  /** 在系统文件管理器(Finder / 资源管理器)中逐个显示(多选时为选中集,VSCode revealResourcesInOS). */
  onRevealInFinder: (paths: string[]) => void;
  /** 每个目录新建一个终端(多选时为选中集;文件取所在目录、同一目录只开一个,VSCode openInIntegratedTerminal). */
  onOpenInTerminal: (paths: string[]) => void;
  /**
   * 移到系统废纸篓(可恢复). 删除路径只此一项,VSCode 同款;按 explorer.confirmDelete 先确认。
   * afterConfirm:确认(或无需确认)后、实际删除前调用(键盘删除用它移动焦点;取消则不调)。
   * 右键菜单调用时跳过 Radix 的关闭焦点还原:焦点去向由实现方负责。
   */
  onTrash: (paths: string[], afterConfirm?: () => void) => void;
  /** 剪切到 in-app 剪贴板(粘贴时移动). */
  onCut: (paths: string[]) => void;
  /** 复制到 in-app 剪贴板(粘贴时复制). */
  onCopy: (paths: string[]) => void;
  /** 粘贴 in-app 剪贴板的内容到目标目录. */
  /** destFromChildFile:destDir 取自焦点所在的文件(见 BatchTransferDeps.destFromChildFile)。 */
  onPaste: (destDir: string, destFromChildFile?: boolean) => void;
  /**
   * 在侧边打开(VSCode explorer.openToSide,文件菜单首项):多选时为选中集(其中的文件夹由实现方滤掉)。未提供则不显示该项。
   */
  onOpenToSide?: (paths: string[]) => void;
  /**
   * 在文件夹中查找…(VSCode filesExplorer.findInFolder,文件夹 / 空白处菜单):多选时为选中集(文件取其所在目录),空白处为根。
   * 未提供则不显示该项。
   */
  onFindInFolder?: (paths: string[]) => void;
  /**
   * 查找文件引用(VSCode markdown.findAllFileReferences,Markdown 文件菜单的 4_search 组;这里另含图片):只对单个文件、
   * canFindFileReferences 为真时显示。未提供则不显示该项。
   */
  onFindFileReferences?: (path: string) => void;
  canFindFileReferences?: (path: string) => boolean;
}

interface ContextMenuProps {
  /** 触发右键的目标 entry;null 表示空白(根目录场景) */
  target: FileEntry | null;
  /** 当前 selectedPaths,用于多选时批量删除提示 */
  selectedPaths: ReadonlySet<string>;
  /** root path,空白右键创建文件 / 文件夹时作为父目录 */
  rootPath: string;
  actions: ContextMenuActions;
  /** 当前剪贴板是否非空(决定"粘贴"项是否显示). */
  hasClipboard: boolean;
  /**
   * 插件贡献的右键菜单项全量快照(打磨 R10:由 FolderTree 一次订阅后下传)。
   * 可见性仍由各菜单按自己的 target/selectedPaths/rootPath 计算,语义不变。
   */
  pluginItems: readonly ExplorerContextMenuItemSpec[];
  children: React.ReactNode;
}

const sepCls = 'my-1 h-px bg-line';

interface CtxItemProps {
  readonly onSelect: () => void;
  readonly variant?: MenuItemVariant;
  /** 右侧计数(design MenuItem trailing 槽)。 */
  readonly trailing?: ReactNode;
  /** 右侧键位(design MenuItem shortcut 槽,不计入可访问名称)。 */
  readonly shortcut?: string;
  /** 置灰(仍显示,选不中;如无剪贴板时的「粘贴」)。 */
  readonly disabled?: boolean;
  readonly children: ReactNode;
}

/**
 * 菜单项 = Radix ContextMenu.Item(asChild)包 design MenuItem:外观与 DropdownMenu 等其它菜单同一实现,
 * 键盘漫游 / Enter·Space 选中 / 关闭焦点还原 / 越界定位仍由 Radix 负责(MenuItem 透传 Radix 注入的 ref 与事件)。
 */
function CtxItem({ onSelect, variant, trailing, shortcut, disabled, children }: CtxItemProps) {
  return (
    <Menu.Item asChild onSelect={onSelect} disabled={disabled}>
      <MenuItem variant={variant} trailing={trailing} shortcut={shortcut} disabled={disabled}>
        {children}
      </MenuItem>
    </Menu.Item>
  );
}

/** group 渲染顺序:内置 4 类固定,其它(plugin 自定义)按字母序追加. */
const BUILTIN_GROUP_ORDER: readonly string[] = ['new', 'edit', 'plugin', 'danger'];

function groupOrderIndex(group: string): number {
  const i = BUILTIN_GROUP_ORDER.indexOf(group);
  return i >= 0 ? i : BUILTIN_GROUP_ORDER.length; // 自定义 group 排在 'danger' 后
}

function comparePluginItemBuckets(a: PluginItemBucket, b: PluginItemBucket): number {
  const ai = groupOrderIndex(a.group);
  const bi = groupOrderIndex(b.group);
  if (ai !== bi) return ai - bi;
  return a.group.localeCompare(b.group);
}

interface PluginItemBucket {
  readonly group: string;
  readonly items: readonly ExplorerContextMenuItemSpec[];
}

const EMPTY_CONTEXT_ACTION_TARGETS: string[] = [];
const EMPTY_PLUGIN_ITEM_BUCKETS: PluginItemBucket[] = [];

export function getContextActionTargets(
  target: FileEntry | null,
  selectedPaths: ReadonlySet<string>,
): string[] {
  if (target === null) return EMPTY_CONTEXT_ACTION_TARGETS;
  if (selectedPaths.has(target.path) && selectedPaths.size > 1) {
    const paths = new Array<string>(selectedPaths.size);
    let i = 0;
    for (const path of selectedPaths) {
      paths[i++] = path;
    }
    return paths;
  }
  return [target.path];
}

/** 把 plugin 贡献项按 group 排序、聚合,过滤不可见. */
export function groupPluginItems(
  raw: readonly ExplorerContextMenuItemSpec[],
  ctx: ExplorerContextMenuItemContext,
): PluginItemBucket[] {
  const visible = filterVisible(raw, ctx);
  if (visible.length === 0) return EMPTY_PLUGIN_ITEM_BUCKETS;
  const groups = groupKeepingOrder(visible, (item) => item.group ?? 'plugin');
  const buckets = new Array<PluginItemBucket>(groups.length);
  for (let i = 0; i < groups.length; i++) {
    buckets[i] = { group: groups[i]!.key, items: groups[i]!.items };
  }
  if (!isSortedBy(buckets, comparePluginItemBuckets)) {
    buckets.sort(comparePluginItemBuckets);
  }
  return buckets;
}

// 右键菜单包装。children 为接收右键的可见区域(行 / 空白容器)。
// 菜单项由 target 类型(文件 / 文件夹 / null=空白)决定。
// V1(2026-05):内置 4 项之后追加 plugin 贡献项,按 group 分组 + 分隔。
export function ContextMenu({
  target,
  selectedPaths,
  rootPath,
  actions,
  hasClipboard,
  pluginItems,
  children,
}: ContextMenuProps) {
  // 插件 when / 菜单文案 / action targets 都延迟到菜单真正打开时执行。虚拟列表每个
  // 可见 FileRow 都挂 ContextMenu,关闭态只保留 Root+Trigger,避免常规滚动/hover/剪贴板
  // 变化触发整批菜单内容构建与 i18n 订阅。
  const [open, setOpen] = useState(false);
  // a11y(A27):默认保留 Radix 关闭后焦点还原;仅「新建/重命名」(会打开自聚焦输入框)一次性跳过。
  const focusRestore = useRef(createMenuFocusRestore()).current;
  // 侧栏隐藏 / 外部拖入时只卸载内容(Radix 内部 open 留作 true)→ 触发区 data-state 按本组件的 open。
  const close = useCallback(() => setOpen(false), []);
  // 菜单开着、以及关闭后到焦点还原为止(Radix FocusScope 卸载后 setTimeout 才还原焦点)触发区带 data-menu-open:
  // 所在树保持活动选中色(tree-active,见 tailwind.css),关菜单不闪一帧非活动(VSCode 无中间帧)。
  const [menuActive, setMenuActive] = useState(false);
  // 触摸 / 笔长按 = 在按下处右键:只开最内层(行)菜单,行上 onContextMenu 的目标登记照常(见 long-press-context-menu)。
  const longPress = useLongPressContextMenu();
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (next && !longPress.acceptOpen()) return;
      setOpen(next);
      if (next) setMenuActive(true);
    },
    [longPress],
  );
  const onFocusRestored = useCallback(() => setMenuActive(false), []);

  return (
    <Menu.Root onOpenChange={onOpenChange}>
      <Menu.Trigger
        data-state={open ? 'open' : 'closed'}
        data-menu-open={menuActive ? '' : undefined}
        asChild
        // 别的菜单开着时右键本行 / 空白处:焦点还在旧菜单 / 已丢失 → 先给到右键的行(树容器),Radix 关闭后据此还原。
        // 捕获阶段:早于行 / 树自己的 contextmenu(同 TabContextMenu)
        onContextMenuCapture={focusContextMenuTargetIfLost}
        onContextMenu={longPress.onContextMenu}
        onPointerDown={longPress.onPointerDown}
      >
        {children}
      </Menu.Trigger>
      {open && (
        <ContextMenuContent
          target={target}
          selectedPaths={selectedPaths}
          rootPath={rootPath}
          actions={actions}
          hasClipboard={hasClipboard}
          pluginItems={pluginItems}
          focusRestore={focusRestore}
          onClose={close}
          onFocusRestored={onFocusRestored}
        />
      )}
    </Menu.Root>
  );
}

interface ContextMenuContentProps extends Omit<ContextMenuProps, 'children'> {
  readonly focusRestore: MenuFocusRestore;
  /** 侧栏保活隐藏 / 外部拖入进入窗口时调用:卸载菜单内容(见 ContextMenuContent 内注释)。稳定引用。 */
  readonly onClose: () => void;
  /** 关闭后焦点还原时(Radix onCloseAutoFocus,还原前同一任务内)调用:撤掉触发区的 data-menu-open。稳定引用。 */
  readonly onFocusRestored: () => void;
}

function ContextMenuContent({
  target,
  selectedPaths,
  rootPath,
  actions,
  hasClipboard,
  pluginItems,
  focusRestore,
  onClose,
  onFocusRestored,
}: ContextMenuContentProps) {
  const t = useT();
  const dismissContextMenu = useDismissContextMenu(onClose);
  // 交互回归修复:侧栏关闭改为保活隐藏(aside hidden)后,菜单 Portal 在 body 上不随隐藏消失 →
  // 悬浮可操作看不见的树,且 Radix 模态菜单令 body pointer-events:none 残留。隐藏即卸载内容
  //(DismissableLayer 卸载即还原 body 样式);layout effect 在绘制前生效,隐藏帧不会画出菜单。
  // 只在打开态订阅可见性,关闭态的每行菜单不因侧栏显隐重渲。Radix ContextMenu.Root 不支持受控
  // open,其内部 open 仍为 true 无副作用:下次右键照常回调 onOpenChange(true) 重新打开。
  const visible = useContext(ExplorerVisibleContext);
  useLayoutEffect(() => {
    if (!visible) onClose();
  }, [visible, onClose]);
  const isFolder = target !== null && target.isDirectory;
  const isBlank = target === null;

  // 插件 when 过滤延迟到菜单真正打开时执行(打磨 R13):groupPluginItems →
  // filterVisible 会逐个跑第三方同步 when() 谓词;虚拟列表里每个可见 FileRow 都
  // 挂一个菜单,常规滚动/hover/剪贴板变化触发的行重渲染本不需要这些计算。
  const pluginCtx: ExplorerContextMenuItemContext = {
    target,
    selectedPaths,
    rootPath,
  };
  const pluginGroups = groupPluginItems(pluginItems, pluginCtx);

  // 本次菜单操作目标:若 target 在多选集中,批量作用于 selectedPaths;否则只
  // target 自身。ContextMenuContent 仅打开时挂载,因此这里不会影响关闭态行渲染。
  const actionTargets = getContextActionTargets(target, selectedPaths);
  const actionTargetCount = actionTargets.length;
  // 多选时「复制路径 / 复制相对路径 / 移到废纸篓」右侧显示条目数(MenuItem trailing 槽)。
  const countTrailing =
    actionTargetCount > 1
      ? t('panels.explorer.ctx.items_count', { count: actionTargetCount })
      : undefined;

  // 右侧键位(VSCode Explorer 右键菜单):与树内按键同一来源(tree-keyboard),按平台格式化(mac ⌘X,其它 Ctrl+X)。
  // 多选时「移到废纸篓」右侧先条目数再键位。
  const platform = detectPlatform();
  const keyOf = (combo: string) => hotkeyText(combo, platform);

  // 创建上下文目录:文件夹 right-click → 它本身;空白 → root(文件行不显示「新建 / 粘贴」)。
  const createParent = (): string => (isFolder ? target!.path : rootPath);

  return (
    <Menu.Portal>
      <Menu.Content
        ref={dismissContextMenu}
        // ↑↓ 到头回绕(VSCode 菜单同)
        loop
        className={CONTEXT_MENU_CONTENT_CLASS_NAME}
        collisionPadding={8}
        // a11y(A27):默认保留 Radix 关闭后焦点还原(Esc / 普通项关闭 → 焦点回触发行,键盘可用)。
        // 仅「新建/重命名」一次性跳过还原 —— 它们随后打开 CreateInput/RenameInput 并 rAF
        // 自聚焦,还原会把焦点抢回行 div(导致 Esc 落错元素被树 hotkeys 吞)。见 menu-close-focus.ts。
        onCloseAutoFocus={(e) => {
          focusRestore.onCloseAutoFocus(e);
          onFocusRestored();
        }}
      >
        {/* 分组与顺序照 VSCode fileActions.contribution.ts(MenuId.ExplorerContext):navigation ─ 4_search ─ 5_cutcopypaste
            ─ 6_copypath ─ 7_modification。空白处 = 根(不列剪切 / 复制 / 路径 / 重命名 / 删除)。 */}
        {/* navigation:文件夹 / 空白处「新建文件… / 新建文件夹…」,文件「在侧边打开」;非空白处「在 Finder 中显示」,
            文件夹「在集成终端中打开」 */}
        {(isFolder || isBlank) && (
          <>
            <CtxItem
              onSelect={() => {
                focusRestore.skipOnce(); // 将打开 CreateInput 并自聚焦 → 跳过还原
                actions.onNewFile(createParent());
              }}
            >
              {t('panels.explorer.ctx.new_file')}
            </CtxItem>
            <CtxItem
              onSelect={() => {
                focusRestore.skipOnce(); // 将打开 CreateInput 并自聚焦 → 跳过还原
                actions.onNewDir(createParent());
              }}
            >
              {t('panels.explorer.ctx.new_folder')}
            </CtxItem>
          </>
        )}
        {!isFolder && !isBlank && actions.onOpenToSide && (
          <CtxItem
            onSelect={() => {
              focusRestore.skipOnce(); // 焦点交给侧边组的编辑器 → 跳过还原(否则 Radix 稍后把焦点抢回树行)
              actions.onOpenToSide?.(actionTargets);
            }}
            shortcut={keyOf(OPEN_TO_SIDE_HOTKEY)}
          >
            {t('panels.explorer.ctx.open_to_side')}
          </CtxItem>
        )}
        {!isBlank && (
          <>
            {/* 多选时作用于全部选中项(VSCode getMultiSelectedResources) */}
            <CtxItem onSelect={() => actions.onRevealInFinder(actionTargets)}>
              {t(osVariantKey('panels.explorer.ctx.reveal_in_finder'))}
            </CtxItem>
            {isFolder && (
              <CtxItem onSelect={() => actions.onOpenInTerminal(actionTargets)}>
                {t('panels.explorer.ctx.open_in_terminal')}
              </CtxItem>
            )}
          </>
        )}

        {/* 4_search:文件夹 / 空白处(= 根)「在文件夹中查找…」;单个文件「查找文件引用」(多选时不显示) */}
        {(isFolder || isBlank) && actions.onFindInFolder && (
          <>
            <Menu.Separator className={sepCls} />
            <CtxItem
              onSelect={() => {
                focusRestore.skipOnce(); // 焦点交给搜索视图的查询框 → 跳过还原
                actions.onFindInFolder?.(isBlank ? [rootPath] : actionTargets);
              }}
              shortcut={keyOf(FIND_IN_FOLDER_HOTKEY)}
            >
              {t('panels.explorer.ctx.find_in_folder')}
            </CtxItem>
          </>
        )}
        {!isFolder && !isBlank && actionTargetCount === 1 && actions.onFindFileReferences && actions.canFindFileReferences?.(target!.path) && (
          <>
            <Menu.Separator className={sepCls} />
            <CtxItem
              onSelect={() => {
                focusRestore.skipOnce(); // 焦点交给引用列表的输入框 → 跳过还原
                actions.onFindFileReferences?.(target!.path);
              }}
            >
              {t('panels.explorer.ctx.find_file_references')}
            </CtxItem>
          </>
        )}

        {/* 5_cutcopypaste:剪切 / 复制(in-app 剪贴板,非空白处);粘贴只在文件夹 / 空白处,常显、无剪贴板时置灰
            (VSCode when ExplorerFolderContext、precondition FileCopiedContext) */}
        <Menu.Separator className={sepCls} />
        {!isBlank && (
          <>
            <CtxItem onSelect={() => actions.onCut(actionTargets)} shortcut={keyOf(TREE_KEY_HOTKEYS.cut)}>
              {t('panels.explorer.ctx.cut')}
            </CtxItem>
            <CtxItem onSelect={() => actions.onCopy(actionTargets)} shortcut={keyOf(TREE_KEY_HOTKEYS.copy)}>
              {t('panels.explorer.ctx.copy')}
            </CtxItem>
          </>
        )}
        {(isFolder || isBlank) && (
          <CtxItem
            onSelect={() => actions.onPaste(createParent())}
            disabled={!hasClipboard}
            shortcut={keyOf(TREE_KEY_HOTKEYS.paste)}
          >
            {t('panels.explorer.ctx.paste')}
          </CtxItem>
        )}

        {!isBlank && (
          <>
            {/* 6_copypath:多选时复制全部(\n 拼接,VSCode 同款) */}
            {/* 右侧键位 = 命令当前生效绑定(VSCode 资源管理器右键「复制路径 ⌥⌘C」) */}
            <Menu.Separator className={sepCls} />
            <CtxItem
              onSelect={() => actions.onCopyPath(actionTargets)}
              trailing={countTrailing}
              shortcut={commandHotkeyText(coApp.commands.get(COPY_FILE_PATH_COMMAND_ID))}
            >
              {t('panels.explorer.ctx.copy_path')}
            </CtxItem>
            <CtxItem
              onSelect={() => actions.onCopyRelativePath(actionTargets)}
              trailing={countTrailing}
              shortcut={commandHotkeyText(coApp.commands.get(COPY_RELATIVE_FILE_PATH_COMMAND_ID))}
            >
              {t('panels.explorer.ctx.copy_relative_path')}
            </CtxItem>

            {/* 7_modification:重命名… / 移到废纸篓(安全删除,可恢复) */}
            <Menu.Separator className={sepCls} />
            <CtxItem
              onSelect={() => {
                focusRestore.skipOnce(); // 将打开 RenameInput 并自聚焦 → 跳过还原
                actions.onRename(target!.path);
              }}
              shortcut={keyOf(TREE_KEY_HOTKEYS.rename)}
            >
              {t('panels.explorer.ctx.rename')}
            </CtxItem>
            <CtxItem
              variant="danger"
              onSelect={() => {
                // 焦点由 onTrash 接管(FolderTree:确认框打开期间在框内,取消回到该行,删除后到相邻项)。
                // Radix 的还原在 setTimeout 里把焦点还给触发行,会抢走确认框的自聚焦(焦点落在遮罩后的树行)。
                focusRestore.skipOnce();
                actions.onTrash(actionTargets);
              }}
              trailing={countTrailing}
              shortcut={keyOf(trashHotkey(platform))}
            >
              {t(osVariantKey('panels.explorer.ctx.trash'))}
            </CtxItem>
          </>
        )}

        {/* Plugin 贡献项,按 group 分组,group 间分隔线。三种菜单状态(文件 /
                文件夹 / 空白)都必有内置项,故有 plugin 段时总要前置分隔符(打磨 R11:
                删除恒真的 builtinHasItems 伪条件)。 */}
        {pluginGroups.length > 0 && <Menu.Separator className={sepCls} />}
        {pluginGroups.map((bucket, gi) => (
          <div key={bucket.group}>
            {gi > 0 && <Menu.Separator className={sepCls} />}
            {bucket.items.map((item) => (
              <CtxItem
                key={item.id}
                // 插件右键项抛错经 runContributedAction 弹 error toast,不再只
                // console.warn(菜单已关,用户看不到失败)。见第二十一轮 P1-AX。
                // race(R54,R51/R52/R53 同族):select 时按 id 从 live coApp.explorerContextMenu
                // 重查 + 用当前 pluginCtx 复检 when 再执行,而非调菜单打开时捕获的 item.fn。
                // 菜单打开期间插件 disable/reload unregister 后旧菜单仍可触发;重查使死项 / 当前
                // ctx 下不可见项静默忽略,不执行已卸载插件代码。
                onSelect={() =>
                  runContributedAction(item.label, () => {
                    const live = coApp.explorerContextMenu.get(item.id);
                    if (!live) return;
                    if (!isExplorerContextMenuItemVisible(live, pluginCtx)) return;
                    return live.fn(pluginCtx);
                  })
                }
              >
                {item.icon && (
                  // 插件图标渲染抛错只替换成错误图标(BDD: plugin-render-isolation)。
                  <span className="mr-2 inline-flex shrink-0 align-middle">
                    <PluginRenderBoundary owner={item} variant="inline">
                      {item.icon}
                    </PluginRenderBoundary>
                  </span>
                )}
                {item.label}
              </CtxItem>
            ))}
          </div>
        ))}
      </Menu.Content>
    </Menu.Portal>
  );
}
