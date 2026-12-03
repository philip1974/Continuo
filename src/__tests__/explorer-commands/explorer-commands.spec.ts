// @vitest-environment jsdom
// BDD:键盘用户的文件 / 资源管理器入口命令(VSCode explorer.newFile / explorer.newFolder /
// workbench.action.files.openFolder / workbench.view.explorer)。见同目录 README 第 1、2 条。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutUiStore } from '@/stores/layout-ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { coApp } from '@/plugins/co-app';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { canonicalHotkey, type Platform } from '@/plugins/command-palette/format-hotkey';
import { PICKER_TOGGLE_HOTKEYS } from '@/plugins/picker/use-picker-toggle-hotkey';
import {
  NEW_FILE_COMMAND_ID,
  NEW_FOLDER_COMMAND_ID,
  OPEN_FOLDER_COMMAND,
  SHOW_EXPLORER_COMMAND,
} from '@/panels/Explorer/explorer-commands';
import { MENU_COMMAND_IDS } from '../../../electron/shared/window-channels';
import { en } from '../../../electron/shared/i18n-locales/en';
import { zh } from '../../../electron/shared/i18n-locales/zh';
import { ko } from '../../../electron/shared/i18n-locales/ko';

beforeEach(() => bootCorePlugins());
afterEach(() => shutdownCorePlugins());

describe('命令注册', () => {
  it.each([
    [NEW_FILE_COMMAND_ID, undefined, 'commands.explorer.category'],
    [NEW_FOLDER_COMMAND_ID, undefined, 'commands.explorer.category'],
    [OPEN_FOLDER_COMMAND.id, 'mod+o', 'commands.file.category'],
    [SHOW_EXPLORER_COMMAND.id, 'mod+shift+e', 'commands.view.category'],
  ])('%s:默认键 %s,三语标题与分类', (id, hotkey, categoryKey) => {
    expect(id).toMatch(/^(explorer\.newFile|explorer\.newFolder|workbench\.action\.files\.openFolder|workbench\.view\.explorer)$/);
    const spec = coApp.commands.get(id);
    expect(spec).toBeDefined();
    expect(spec!.hotkey).toBe(hotkey);
    expect(spec!.categoryKey).toBe(categoryKey);
    for (const catalog of [en, zh, ko] as ReadonlyArray<Record<string, string>>) {
      expect(catalog[spec!.titleKey!]).toBeTruthy();
      expect(catalog[categoryKey]).toBeTruthy();
    }
  });
});

// 写死 accelerator 的应用菜单源码(模板在 app-menu.ts,dock 菜单等在 index.ts)。
const MENU_SOURCES = ['electron/main/app-menu.ts', 'electron/main/index.ts'];

describe('默认键不冲突', () => {
  // Electron 应用菜单里写死的 accelerator(CmdOrCtrl → mod),与 renderer 命令同一按键空间。
  const menuAccelerators = (): string[] => {
    const src = MENU_SOURCES.map((f) => readFileSync(join(process.cwd(), f), 'utf8')).join('\n');
    return Array.from(src.matchAll(/accelerator:\s*'([^']+)'/g), (m) =>
      m[1]!.toLowerCase().replace('cmdorctrl', 'mod'),
    );
  };

  it.each(['mac', 'other'] as Platform[])('%s:⌘O / ⌘⇧E 不与其它命令默认键、picker 保留键、应用菜单快捷键重合', (platform) => {
    const mine = new Set<string>([OPEN_FOLDER_COMMAND.id, SHOW_EXPLORER_COMMAND.id]);
    const others = [
      ...coApp.commands.getAll().filter((c) => !mine.has(c.id) && c.hotkey).map((c) => c.hotkey!),
      ...Object.values(PICKER_TOGGLE_HOTKEYS),
      ...menuAccelerators(),
    ].map((h) => canonicalHotkey(h, platform));
    expect(others.length).toBeGreaterThan(5);
    for (const hotkey of [OPEN_FOLDER_COMMAND.hotkey, SHOW_EXPLORER_COMMAND.hotkey]) {
      expect(others).not.toContain(canonicalHotkey(hotkey, platform));
    }
  });
});

// 关闭文件夹(标题栏菜单 / 命令 workbench.action.closeFolder):文件树(含菜单的焦点还原目标「更多操作」)随之卸载 →
// 焦点丢失时交给侧栏空态(「打开文件夹」,同显示资源管理器无工作区时的落点);焦点在别处(编辑器 / 命令面板还原到的元素)→ 不抢。
describe('关闭文件夹后的焦点', () => {
  let frames: FrameRequestCallback[] = [];
  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    useLayoutUiStore.setState({ sidebarOpen: true });
    useWorkspaceStore.getState().setRoot('/ws-close');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });
  const flushFrames = (): void => frames.splice(0).forEach((cb) => cb(0));
  /** 模拟 React 提交:关闭后文件树卸载、空态挂载。 */
  const swapToEmptyState = (): void => {
    document.querySelector('[data-tree]')!.remove();
    const btn = document.createElement('button');
    btn.setAttribute('data-open-folder', '');
    document.querySelector('[data-workbench-part="sidebar"]')!.prepend(btn); // 资源管理器内容在拖拽条之前
  };

  it('焦点在被卸载的文件树里 → 下一帧交给空态「打开文件夹」', () => {
    document.body.innerHTML =
      '<aside data-workbench-part="sidebar"><div data-tree><button data-more>more</button></div></aside><div data-workbench-part="dock"><textarea></textarea></div>';
    document.querySelector<HTMLElement>('[data-more]')!.focus();
    void coApp.commands.get('workbench.action.closeFolder')!.fn();
    expect(useWorkspaceStore.getState().root).toBeNull();
    swapToEmptyState();
    flushFrames();
    expect(document.activeElement).toBe(document.querySelector('[data-open-folder]'));
  });

  // 从命令面板执行(焦点在文件树行上打开面板):面板关闭时要还原的树行已卸载,祖先回退落到侧栏调宽拖拽条(侧栏里仍有的
  // [tabindex="0"])→ 下一帧焦点在侧栏里 → 同样交给空态「打开文件夹」,←/→ 不会改侧栏宽度
  it('命令面板关闭把焦点还原到侧栏调宽拖拽条 → 下一帧交给空态「打开文件夹」', () => {
    document.body.innerHTML =
      '<aside data-workbench-part="sidebar"><div data-tree><div role="treeitem" tabindex="0">row</div></div><div role="separator" tabindex="0"></div></aside><div data-workbench-part="dock"><textarea></textarea></div>';
    document.querySelector<HTMLElement>('[role="treeitem"]')!.focus();
    void coApp.commands.get('workbench.action.closeFolder')!.fn();
    swapToEmptyState();
    document.querySelector<HTMLElement>('[role="separator"]')!.focus(); // 弹窗焦点还原的祖先回退
    flushFrames();
    expect(document.activeElement).toBe(document.querySelector('[data-open-folder]'));
  });

  it('焦点在编辑器(侧栏外)→ 不抢', () => {
    document.body.innerHTML =
      '<aside data-workbench-part="sidebar"><div data-tree></div></aside><div data-workbench-part="dock"><textarea></textarea></div>';
    const editor = document.querySelector('textarea')!;
    editor.focus();
    void coApp.commands.get('workbench.action.closeFolder')!.fn();
    swapToEmptyState();
    flushFrames();
    expect(document.activeElement).toBe(editor);
  });
});

// 应用菜单里「即某条命令」的菜单项(MENU_COMMAND_IDS:文件 → 打开文件夹… ⌘O 等)的 accelerator 由 renderer 推送的生效键位换算
//(只显示,见 app-menu-bar);菜单里写死 accelerator 的非命令项(新建窗口 / 重新加载 / 关闭窗口)不得与任何命令默认键 /
// picker 保留键重合,否则一个按键两个动作。
describe('菜单项即命令;写死的菜单快捷键不与命令按键冲突', () => {
  const literalMenuAccelerators = (): string[] => {
    const src = MENU_SOURCES.map((f) => readFileSync(join(process.cwd(), f), 'utf8')).join('\n');
    return Array.from(src.matchAll(/accelerator:\s*'([^']+)'/g), (m) => m[1]!.toLowerCase().replace('cmdorctrl', 'mod'));
  };

  it('每个菜单命令都已注册', () => {
    for (const id of MENU_COMMAND_IDS) expect(coApp.commands.get(id), id).toBeDefined();
  });

  it.each(['mac', 'other'] as Platform[])('%s', (platform) => {
    const literal = literalMenuAccelerators().map((h) => canonicalHotkey(h, platform));
    // 新建窗口 / 重新加载 / 强制重新加载(关闭窗口已改为命令项,键位来自键位表)
    expect(literal.length).toBeGreaterThanOrEqual(3);
    const others = [
      ...coApp.commands
        .getAll()
        // 「新建窗口」命令(⇧⌘N)与菜单 文件 → 新建窗口 同一动作(renderer 先处理,菜单项兜底没有窗口时)
        .filter((c) => c.id !== 'window.new')
        .flatMap((c) => [c.hotkey, ...(c.secondaryHotkeys ?? [])])
        .filter((h): h is string => !!h),
      ...Object.values(PICKER_TOGGLE_HOTKEYS),
    ].map((h) => canonicalHotkey(h, platform));
    for (const hotkey of literal) expect(others, hotkey).not.toContain(hotkey);
  });
});
