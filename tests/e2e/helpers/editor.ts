import { expect, type Locator, type Page } from '@playwright/test';
import { expandTreeItem, openTreeItem } from './explorer';

export const EDITOR_NO_FILE_OPEN = /^(未打开文件|No file open|열린 파일 없음)$/;
export const EDITOR_NO_FILE_OPEN_TEXT = /(未打开文件|No file open|열린 파일 없음)/;
// 多个编辑器组时名称带组号「编辑器标签，编辑器组 N」(122b7004);单组时不带。
export const EDITOR_TABS = /^(编辑器标签|Editor tabs|편집기 탭)(，编辑器组 \d+|, Editor Group \d+|, 편집기 그룹 \d+)?$/;
export const EDITOR_SAVE_LABEL = /^(保存|Save|저장)$/;
export const EDITOR_MODE_EDIT = /^(编辑|Edit|편집)$/;
export const EDITOR_MODE_SOURCE = /^(源码|Source|소스)$/;
export const EDITOR_MODE_PREVIEW = /^(预览|Preview|미리보기)$/;
export const EDITOR_CLOSE_README_MD = /^(关闭 README\.md|Close README\.md|README\.md 닫기)$/;
export const EDITOR_CLOSE_A_TS = /^(关闭 a\.ts|Close a\.ts|a\.ts 닫기)$/;
export const EDITOR_CLOSE_B_TS = /^(关闭 b\.ts|Close b\.ts|b\.ts 닫기)$/;
export const DOCK_EMPTY_MESSAGE =
  /(所有面板都关掉了|All panels are closed|모든 패널이 닫혀 있습니다)/;
export const DOCK_RESTORE_DEFAULT_LAYOUT =
  /^(恢复默认布局|Restore default layout|기본 레이아웃 복원)$/;
export const DOCK_CLOSE_EDITOR =
  /^(关闭 (编辑器|Editor)|Close (编辑器|Editor)|(편집기|Editor) 닫기)$/;
// 终端 tab 标题 = 前台进程名(shell 空闲时即 shell 名,VSCode `${process}`);进程名未知时为默认名「终端 N」(terminal-title)。
const TERMINAL_TITLE = String.raw`(?:(?:Terminal|终端|터미널) \d+|zsh|bash|fish|sh|dash|pwsh|powershell|cmd)`;
export const DOCK_CLOSE_TERMINAL = new RegExp(`^(关闭 ${TERMINAL_TITLE}|Close ${TERMINAL_TITLE}|${TERMINAL_TITLE} 닫기)$`);
export const DOCK_CLOSE_BUTTON = /^(关闭 .+|Close .+|.+ 닫기)$/;
export const DOCK_POPOUT = /^(弹出到独立窗口|Pop out to standalone window|독립 창으로 팝아웃)$/;
// 终端输入框可访问名(VSCode「Terminal 1, zsh」):「Terminal N, 标题」/「终端 N，标题」/「터미널 N, 标题」;标题即默认名时只「终端 N」;无序号「终端，标题」。
export const TERMINAL_INPUT = /^(?:Terminal|终端|터미널)(?: \d+|[,，])/;
export const TERMINAL_PANEL_TAB = new RegExp(`^${TERMINAL_TITLE}(?= |$)`);
// 关闭脏 tab 的 VSCode 式确认框「是否要保存对 X 的更改?」+ 保存 / 不保存 / 取消。
export const EDITOR_SAVE_CHANGES_TITLE =
  /(是否要保存对「.+」的更改？|Do you want to save the changes you made to .+\?|.+의 변경 내용을 저장하시겠습니까\?)/;
export const EDITOR_DONT_SAVE = /^(不保存|Don't Save|저장 안 함)$/;
export const EDITOR_SAVE = /^(保存|Save|저장)$/;
export const EDITOR_CANCEL = /(取消|Cancel|취소)/;

export const EDITOR_UNSAVED_CHANGES_SELECTOR = [
  '[aria-label="未保存的更改"]',
  '[aria-label="Unsaved changes"]',
  '[aria-label="저장되지 않은 변경 사항"]',
].join(', ');

export function editorModeButton(window: Page, name: string | RegExp): Locator {
  return window.locator('main').getByRole('radio', { name }).first();
}

export function editorTab(window: Page, name: string | RegExp): Locator {
  return window
    .getByRole('tablist', { name: EDITOR_TABS })
    .getByRole('tab')
    .filter({ hasText: name })
    .first();
}

export function editorTabItem(window: Page, name: string | RegExp): Locator {
  return window
    .getByRole('tablist', { name: EDITOR_TABS })
    .locator('div.wm-tab-nav-item')
    .filter({ hasText: name })
    .first();
}

export async function openWorkspaceFile(
  window: Page,
  pathSegments: readonly string[],
): Promise<void> {
  if (pathSegments.length === 0) {
    throw new Error('openWorkspaceFile requires at least one path segment');
  }
  for (const segment of pathSegments.slice(0, -1)) {
    await expandTreeItem(window, new RegExp(`^${escapeRegExp(segment)}$`));
  }
  const fileName = pathSegments[pathSegments.length - 1]!;
  await openTreeItem(window, new RegExp(`^${escapeRegExp(fileName)}$`));
  await expect(window.locator('header').first()).toContainText(fileName, {
    timeout: 10_000,
  });
}

/**
 * 旧版本保存的主窗 dock 布局:编辑器组是浮动组,网格里是 Output。dock 已关掉浮动入口(disableFloatingGroups,
 * BDD: dock-no-floating-groups),浮动组只会来自这种旧布局的恢复(fromJSON)。配合 with-workspace 的
 * `test.use({ dockLayout: FLOATING_EDITOR_LAYOUT })` 与 floatEditorOverTerminal 使用。
 */
export const FLOATING_EDITOR_LAYOUT = {
  grid: {
    root: {
      type: 'branch',
      data: [{ type: 'leaf', data: { views: ['output'], activeView: 'output', id: '1' }, size: 1000 }],
      size: 700,
    },
    width: 1000,
    height: 700,
    orientation: 'HORIZONTAL',
  },
  panels: {
    output: { id: 'output', contentComponent: 'output', title: 'Output' },
    editor: { id: 'editor', contentComponent: 'editor', title: 'Editor', params: { titleKey: 'panels.editor.title' } },
  },
  activeGroup: '1',
  floatingGroups: [
    { data: { views: ['editor'], activeView: 'editor', id: '2' }, position: { left: 60, top: 60, width: 480, height: 360 } },
  ],
};

/**
 * 浮动编辑器组(布局按 FLOATING_EDITOR_LAYOUT 恢复)下新建终端:终端进网格里的组,浮动的编辑器组盖在它上面。
 * 返回浮动编辑器组与终端的重叠区中心(页面坐标),拖放落在这里 = 落在浮动组上、坐标也在终端范围内。
 */
export async function floatEditorOverTerminal(window: Page): Promise<{ x: number; y: number }> {
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(window.getByRole('textbox', { name: TERMINAL_INPUT })).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .not.toBe('');
  const floating = window.locator('.dv-resize-container [data-editor-panel-root]');
  await expect(floating).toHaveCount(1);
  const host = window.locator('[data-testid=terminal-panel-view-xterm-host]');
  await expect(host).toBeVisible();
  await expect(window.locator('.dv-resize-container [data-testid=terminal-panel-view-xterm-host]')).toHaveCount(0);
  const [f, t] = [(await floating.boundingBox())!, (await host.boundingBox())!];
  const left = Math.max(f.x, t.x);
  const right = Math.min(f.x + f.width, t.x + t.width);
  const top = Math.max(f.y + 40, t.y); // 避开浮动组的 tab 栏
  const bottom = Math.min(f.y + f.height, t.y + t.height);
  expect(right - left).toBeGreaterThan(40);
  expect(bottom - top).toBeGreaterThan(40);
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 源码模式:Cmd/Ctrl+click 第一个渲染出的 .cm-line 里 needle 的第二个字符(markdown 链接跳转用例共用)。 */
export async function cmdClickSource(win: Page, needle: string): Promise<void> {
  const line = win.locator('.cm-line').first();
  await expect(line).toContainText(needle, { timeout: 10_000 });
  // 目标落在滚动视口内才取坐标:⌃- 回到原处后活动行立即更新,滚回去却在下一帧 measure 里才执行,此前取到视口外的坐标
  //(第五次全量 e2e:y = -3943,点空、没有跳转)
  let box: { x: number; y: number } | null = null;
  await expect
    .poll(async () => {
      box = await line.evaluate((el, text) => {
        const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.textContent!.indexOf(text);
          if (i < 0) continue;
          const r = el.ownerDocument.createRange();
          r.setStart(n, i + 1);
          r.setEnd(n, i + 2);
          const b = r.getBoundingClientRect();
          const view = el.closest('.cm-scroller')!.getBoundingClientRect();
          const y = b.y + b.height / 2;
          return y > view.top && y < view.bottom ? { x: b.x + b.width / 2, y } : null;
        }
        return null;
      }, needle);
      return box !== null;
    })
    .toBe(true);
  await win.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control');
  await win.mouse.click(box!.x, box!.y);
  await win.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control');
}
