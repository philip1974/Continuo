// BDD: command-discoverability —— 菜单 / 右键 / 标题栏里的常用动作注册为命令(三语标题 + 分类,无默认键);
// 英文命令标题统一 Title Case。见同目录 README 第 2、3 条。
import { describe, expect, it } from 'vitest';
import { bootCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';
import { isLinuxRuntime, isWindowsRuntime } from '@/lib/path-cross';

type Key = keyof typeof en;

// 「在 Finder 中显示活动文件」按运行平台措辞(VSCode REVEAL_IN_OS_LABEL;逐平台标题见 win-linux-parity 第 5 条)。
// node 环境的 navigator.platform 即 process.platform(linux / win32 / darwin)
const REVEAL_IN_OS_TITLE = isWindowsRuntime()
  ? 'Reveal Active File in File Explorer'
  : isLinuxRuntime()
    ? 'Open Containing Folder of Active File'
    : 'Reveal Active File in Finder';

// 命令 id → 英文标题 / 分类(无分类 = null)
const NEW_COMMANDS: Record<string, readonly [string, string | null]> = {
  'workbench.action.quickOpen': ['Go to File…', null],
  'workbench.action.showCommands': ['Show All Commands', null],
  'workbench.action.closeWindow': ['Close Window', 'Window'],
  'workbench.action.reloadWindow': ['Reload Window', 'Window'],
  'workbench.action.zoomIn': ['Zoom In', 'View'],
  'workbench.action.zoomOut': ['Zoom Out', 'View'],
  'workbench.action.zoomReset': ['Reset Zoom', 'View'],
  'workbench.action.toggleFullScreen': ['Toggle Full Screen', 'View'],
  'workbench.action.closeOtherEditors': ['Close Other Editors in Group', 'View'],
  'workbench.action.closeEditorsToTheRight': ['Close Editors to the Right in Group', 'View'],
  'workbench.action.closeUnmodifiedEditors': ['Close Saved Editors in Group', 'View'],
  'workbench.action.closeEditorsInGroup': ['Close All Editors in Group', 'View'],
  copyFilePath: ['Copy Path of Active File', 'File'],
  copyRelativeFilePath: ['Copy Relative Path of Active File', 'File'],
  revealFileInOS: [REVEAL_IN_OS_TITLE, 'File'],
  'markdown.switchToEditMode': ['Switch to Edit Mode', 'Markdown'],
  'markdown.switchToSourceMode': ['Switch to Source Mode', 'Markdown'],
  'markdown.switchToPreviewMode': ['Switch to Preview Mode', 'Markdown'],
  'workbench.files.action.collapseExplorerFolders': ['Collapse Folders in Explorer', 'Explorer'],
  'workbench.files.action.refreshFilesExplorer': ['Refresh Explorer', 'Explorer'],
  'workbench.action.closeFolder': ['Close Folder', 'File'],
  'workbench.view.output': ['Show Output', 'View'],
  'workbench.view.debug': ['Show Debug', 'View'],
  'workbench.action.moveEditorGroupToNewWindow': ['Move Group into New Window', 'View'],
};

const ZOOM_COMMANDS = new Set(['workbench.action.zoomIn', 'workbench.action.zoomOut', 'workbench.action.zoomReset']);
// 显示输出 / 显示调试后来补上 VSCode 默认键 ⇧⌘U / ⇧⌘D(见 src/__tests__/workbench-vscode-default-keys/)
// 复制路径 / 复制相对路径补上 VSCode 默认键 ⌥⌘C / ⇧⌥⌘C(见 src/__tests__/explorer-commands/ 第 6 条)
const KEYED_COMMANDS = new Set([
  ...ZOOM_COMMANDS,
  'workbench.view.output',
  'workbench.view.debug',
  'copyFilePath',
  'copyRelativeFilePath',
  // 切换全屏:F11 / mac ⌃⌘F(VSCode 同;见 workbench-layout-visibility)
  'workbench.action.toggleFullScreen',
  // 关闭窗口:⇧⌘W / Ctrl+Shift+W(应用菜单「关闭窗口」原写死的键位改由键位表提供,可改键;见 app-menu-bar)
  'workbench.action.closeWindow',
  // 关闭组中的其他编辑器:mac ⌥⌘T(VSCode editorCommands 同;见 editor-tab-management 5a)
  'workbench.action.closeOtherEditors',
]);

describe('关闭窗口的默认键', () => {
  it('workbench.action.closeWindow 默认 mod+shift+w(键位表可见可改;菜单「关闭窗口」显示其生效键位)', () => {
    bootCorePlugins();
    expect(coApp.commands.get('workbench.action.closeWindow')?.hotkey).toBe('mod+shift+w');
  });
});

describe('常用动作注册为命令', () => {
  it('核心插件注册全部新命令:三语标题 + 分类,无默认键', () => {
    bootCorePlugins();
    for (const [id, [title, category]] of Object.entries(NEW_COMMANDS)) {
      const spec = coApp.commands.get(id);
      expect(spec, id).toBeDefined();
      // 缩放命令带 VSCode 默认键(见 src/__tests__/window-zoom/);显示输出 / 调试同(见 workbench-vscode-default-keys)
      if (!KEYED_COMMANDS.has(id)) expect(spec!.hotkey, id).toBeUndefined();
      const titleKey = spec!.titleKey as Key;
      expect(en[titleKey], id).toBe(title);
      expect(zh[titleKey], id).toBeTruthy();
      expect(ko[titleKey], id).toBeTruthy();
      expect(zh[titleKey], id).not.toBe(title);
      expect(ko[titleKey], id).not.toBe(title);
      if (category === null) {
        expect(spec!.category, id).toBeUndefined();
      } else {
        expect(en[spec!.categoryKey as Key], id).toBe(category);
        expect(zh[spec!.categoryKey as Key], id).toBeTruthy();
        expect(ko[spec!.categoryKey as Key], id).toBeTruthy();
      }
    }
  });
});

// VSCode 这些命令无 category(Action2 未设;命令面板显示为「Go Back」「New Window」等,不带「View:」/「Window:」前缀)。
describe('与 VSCode 一致无分类前缀的命令', () => {
  it('转到行/列… / 转到编辑器中的符号… / 转到工作区中的符号… / 返回 / 前进 / 新建窗口 无 category', () => {
    bootCorePlugins();
    for (const id of [
      'workbench.action.gotoLine',
      'workbench.action.gotoSymbol',
      'workbench.action.showAllSymbols',
      'workbench.action.navigateBack',
      'workbench.action.navigateForward',
      'window.new',
    ]) {
      const spec = coApp.commands.get(id);
      expect(spec, id).toBeDefined();
      expect(spec!.category, id).toBeUndefined();
      expect(spec!.categoryKey, id).toBeUndefined();
    }
  });
});

// VSCode 命令标题风格:Title Case,只有虚词小写(between:VSCode「Toggle between Light/Dark Themes」)。
// 'from':VSCode「Detect Indentation from Content」(editor.action.detectIndentation)照抄;'at' / 'with':VSCode「Open Editor at
// Index」「Join Editor Group with Next Group」照抄;'as':VSCode「Reopen as Source Text」(imagePreview.reopenAsText)照抄
const LOWERCASE_WORDS = new Set(['in', 'to', 'the', 'of', 'and', 'a', 'an', 'for', 'on', 'into', 'between', 'from', 'at', 'with', 'as']);

describe('英文命令标题大小写统一', () => {
  it('核心命令英文标题每个实词首字母大写(「Toggle Explorer Sidebar」)', () => {
    bootCorePlugins();
    const bad: string[] = [];
    for (const spec of coApp.commands.getAll()) {
      const title = spec.titleKey ? (en[spec.titleKey as Key] ?? spec.title) : spec.title;
      const words = title.replace(/…$/, '').split(' ');
      words.forEach((word, i) => {
        const first = word.charAt(0);
        if (first !== first.toLowerCase() || first === first.toUpperCase()) return;
        if (i > 0 && LOWERCASE_WORDS.has(word)) return;
        bad.push(`${spec.id}: ${title}`);
      });
    }
    expect(bad).toEqual([]);
    expect(en['settings.explorer.toggle_sidebar']).toBe('Toggle Explorer Sidebar');
  });
});
