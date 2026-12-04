import { expect, type Locator, type Page } from '@playwright/test';

// 头部按钮 / 右键菜单「新建文件…」(带省略号,同 VSCode)
export const EXPLORER_NEW_FILE = /^(新建文件|New File|새 파일)…$/;
export const EXPLORER_NEW_FOLDER = /^(新建文件夹|New Folder|새 폴더)…$/;
export const EXPLORER_REFRESH = /^(刷新资源管理器|Refresh Explorer|탐색기 새로 고침)$/;
export const EXPLORER_COLLAPSE_ALL = /^(在资源管理器中折叠文件夹|Collapse Folders in Explorer|탐색기에서 폴더 축소)$/;
export const EXPLORER_EMPTY_FOLDER =
  /^(此文件夹为空|This folder is empty|이 폴더는 비어 있습니다)$/;
export const EXPLORER_EXPAND_ALL = /^(全部展开|Expand All|모두 펼치기)$/;
export const EXPLORER_CLOSE_FOLDER = /^(关闭文件夹|Close Folder|폴더 닫기)$/;
export const EXPLORER_OPEN_RECENT = /^(打开最近的文件夹|Open Recent|최근 폴더 열기)$/;
export const EXPLORER_OPEN_FOLDER = /^(打开文件夹|Open Folder|폴더 열기)$/;
export const EXPLORER_NO_FOLDER_OPEN = /^(未打开文件夹|No folder open|열린 폴더 없음)$/;
export const EXPLORER_NO_FOLDER_OPEN_TEXT = /(未打开文件夹|No folder open|열린 폴더 없음)/;
export const EXPLORER_RECENT_TEXT = /(最近打开|Recent|최근 열기)/;
export const EXPLORER_RENAME = /(重命名|Rename|이름 바꾸기)/;
export const EXPLORER_TRASH = /(移到废纸篓|Move to Trash|휴지통으로 이동)/;
export const EXPLORER_CUT = /^(剪切|Cut|잘라내기)$/;
export const EXPLORER_COPY = /^(复制|Copy|복사)$/;
export const EXPLORER_REVEAL_IN_FINDER = /^(在 Finder 中显示|Reveal in Finder|Finder에서 보기)$/;
export const EXPLORER_COPY_PATH = /^(复制路径|Copy Path|경로 복사)(?:\s+.+)?$/;
export const EXPLORER_COPY_RELATIVE_PATH =
  /^(复制相对路径|Copy Relative Path|상대 경로 복사)(?:\s+.+)?$/;
export const EXPLORER_MORE_ACTIONS = /^(更多操作|More Actions|기타 작업)…$/;
/** dock 组头「打开视图…」菜单按钮(VSCode workbench.action.openView 同名)。 */
export const DOCK_OPEN_VIEW = /^(打开视图…|Open View…|뷰 열기…)$/;
/** 活动栏「资源管理器」按钮的可访问名称(固定;侧栏开 / 关只在 aria-pressed,BDD: src/__tests__/screen-reader-structure/)。 */
export const EXPLORER_TOGGLE = /^(资源管理器|Explorer|탐색기)$/;
/** getByRole('button', EXPLORER_HIDE):侧栏开着时的资源管理器按钮(点了隐藏)。 */
export const EXPLORER_HIDE = { name: EXPLORER_TOGGLE, pressed: true } as const;
/**
 * getByRole('button', EXPLORER_SHOW):侧栏关着时的资源管理器按钮(点了显示)。Playwright 把没有 aria-pressed 的按钮也算
 * pressed=false:设置页开着时(导航里有同名「资源管理器」分类按钮)须限定在活动栏 `[data-workbench-part="activitybar"]` 里找。
 */
export const EXPLORER_SHOW = { name: EXPLORER_TOGGLE, pressed: false } as const;
export const SIDEBAR_HIDDEN_TEXT = /(侧栏已隐藏|Sidebar hidden|사이드바 숨김)/;
const SIDEBAR_RESIZE = /^(拖拽改变宽度|Drag to resize|드래그하여 너비 조절)$/;
export const EXPLORER_OPEN_IN_TERMINAL =
  /^(在集成终端中打开|Open in Integrated Terminal|통합 터미널에서 열기)$/;
export const EXPLORER_NEW_FILE_PLACEHOLDER = /^(新建文件名…|New file name…|새 파일 이름…)$/;
export const EXPLORER_NEW_FOLDER_PLACEHOLDER = /^(新建文件夹名…|New folder name…|새 폴더 이름…)$/;

export function explorerSidebar(window: Page): Locator {
  return window.locator('aside[data-workbench-part="sidebar"]');
}

export function sidebarResizeHandle(window: Page): Locator {
  return explorerSidebar(window).getByRole('separator', {
    name: SIDEBAR_RESIZE,
  });
}

export async function dragSidebarResize(window: Page, deltaX: number): Promise<void> {
  const handle = sidebarResizeHandle(window);
  await expect(handle).toBeVisible({ timeout: 10_000 });
  const box = await handle.boundingBox();
  if (!box) throw new Error('sidebar resize handle box null');
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  // 真实鼠标(分隔条听 pointer 事件;合成 MouseEvent 不产生 pointer 事件)
  await window.mouse.move(startX, startY);
  await window.mouse.down();
  await window.mouse.move(startX + deltaX, startY, { steps: 4 });
  await window.mouse.up();
}

/** 触摸拖动侧栏分隔条(CDP 触摸事件:只产生 pointer / touch 事件,没有兼容 mousemove)。 */
export async function touchDragSidebarResize(window: Page, deltaX: number): Promise<void> {
  const handle = sidebarResizeHandle(window);
  await expect(handle).toBeVisible({ timeout: 10_000 });
  const box = await handle.boundingBox();
  if (!box) throw new Error('sidebar resize handle box null');
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  const cdp = await window.context().newCDPSession(window);
  try {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 6; i += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + Math.round((deltaX * i) / 6), y }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach();
  }
}

/**
 * 删除确认框(explorer.confirmDelete 默认开)里点「移到废纸篓」:右键 / 键盘删除后调用。
 * 初始焦点在「取消」,须显式点确认按钮。
 */
export async function confirmExplorerTrash(window: Page): Promise<void> {
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: EXPLORER_TRASH }).click();
  await expect(dialog).toBeHidden();
}

export function explorerTreeItem(window: Page, name: string | RegExp): Locator {
  return window.getByRole('treeitem', { name }).first();
}

const exactText = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
/** 行的名称元素(FileRow 的 data-explorer-name;git 徽标字母 / 链接角标 / 读屏文字是其兄弟,不参与匹配)。 */
const ROW_NAME = ':scope > [data-explorer-name]';

/**
 * 资源管理器文件树(data-explorer-file-tree)里名称恰为 name 的行。只在这棵树里找:搜索结果 / 大纲等别的 tree 里的同名项不算。
 * 按名称元素的文字定位,不依赖样式类(第 217 轮把文件名的 `truncate` 换成 `overflow-hidden text-ellipsis whitespace-pre` 后,
 * 按 `span.truncate` 定位的用例全部失效),也不把同为 span 的 git 徽标字母(名为 `M` / `U` 的文件)当成名称;不用 getByRole 的
 * name —— 行的可访问名称还带读屏用的 git 状态(「a.ts, 已修改」)。
 */
export function explorerRow(window: Page, name: string): Locator {
  return window
    .locator('[data-explorer-file-tree]')
    .getByRole('treeitem')
    .filter({ has: window.locator(ROW_NAME, { hasText: exactText(name) }) });
}

/** explorerRow 的名称元素(git 装饰颜色类在它上面)。 */
export function explorerRowName(window: Page, name: string): Locator {
  return explorerRow(window, name).locator(ROW_NAME);
}

export async function expandTreeItem(window: Page, name: string | RegExp): Promise<void> {
  const row = explorerTreeItem(window, name);
  await expect(row).toBeVisible({ timeout: 10_000 });
  const expanded = await row.getAttribute('aria-expanded');
  if (expanded !== 'true') {
    await row.click();
  }
}

/**
 * 双击打开文件 = 常驻打开(焦点进编辑器;VSCode 同):连续打开多个文件各占一个 tab。单击是以预览方式打开,下一次单击会
 * 原位替换它(workbench.editor.enablePreview,见 src/__tests__/editor-preview-tab/)—— 要验证预览行为的用例直接单击行。
 */
export async function openTreeItem(window: Page, name: string | RegExp): Promise<void> {
  const row = explorerTreeItem(window, name);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.dblclick();
}


export function explorerMoreActionsButton(window: Page): Locator {
  // 大纲分区展开时其标题栏也有同名「更多操作…」(VSCode 每个视图标题栏同名);资源管理器标题栏在前
  return explorerSidebar(window)
    .getByRole('button', {
      name: EXPLORER_MORE_ACTIONS,
    })
    .first();
}

export function dockHeaderMoreActionsButton(window: Page): Locator {
  return window
    .locator('.dockview-theme-abyss')
    .getByRole('button', { name: DOCK_OPEN_VIEW })
    .last();
}
