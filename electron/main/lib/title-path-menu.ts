// macOS 自定义标题栏(hiddenInset 没有原生标题)⌘ 点击 / 右键标题 → 代理文件的逐级路径菜单(原生标题栏 ⌘ 点击的同款;popout 子窗是
// 原生标题栏,setRepresentedFilename 后系统自带)。照 VSCode window.ts provideCustomTitleContextMenu:文件在最上,往下逐级是所在
// 目录 … 根「/」;点一级 = 在 Finder 中显示(文件项显示文件本身,目录项显示其下一级 —— 即在该目录里选中下一级)。
// e2e(CONTINUO_E2E=1)不弹原生菜单、不打开 Finder:记到 globalThis.__continuoTitlePathMenu,按下标模拟点击并记下要显示的路径。
// BDD: src/__tests__/macos-native-integration/
import { Menu, shell, type BrowserWindow } from 'electron';
import path from 'node:path';
import { unmnemonicLabel } from '../menu-mnemonic';

export interface TitlePathEntry {
  readonly label: string;
  /** 点击后在 Finder 中显示的路径。 */
  readonly reveal: string;
}

/** 绝对 posix 路径的逐级菜单项(文件在前);非绝对路径 → []。 */
export function titlePathEntries(filePath: string): TitlePathEntry[] {
  if (!path.posix.isAbsolute(filePath)) return [];
  const segments = filePath.split('/');
  const out: TitlePathEntry[] = [];
  for (let i = segments.length; i > 0; i--) {
    const isFile = i === segments.length;
    // 目录项显示的是其下一级(在该目录里选中),同 VSCode pathOffset++
    const reveal = segments.slice(0, isFile ? i : i + 1).join('/') || '/';
    const labelPath = isFile ? reveal : path.posix.dirname(reveal);
    const label = path.posix.basename(labelPath) || '/';
    out.push({ label, reveal });
  }
  return out;
}

export interface TitlePathMenuE2eHook {
  /** 最近一次弹出的菜单项(未弹出过 → null)。 */
  last: TitlePathEntry[] | null;
  /** 模拟点击过的项要在 Finder 中显示的路径(e2e 不真的打开 Finder)。 */
  readonly revealed: string[];
  click(index: number): boolean;
}

function e2eHook(): TitlePathMenuE2eHook {
  const g = globalThis as { __continuoTitlePathMenu?: TitlePathMenuE2eHook };
  if (!g.__continuoTitlePathMenu) {
    const hook: TitlePathMenuE2eHook = {
      last: null,
      revealed: [],
      click: (index) => {
        const entry = hook.last?.[index];
        if (!entry) return false;
        hook.revealed.push(entry.reveal);
        return true;
      },
    };
    g.__continuoTitlePathMenu = hook;
  }
  return g.__continuoTitlePathMenu;
}

/** 在窗口上弹出 filePath 的逐级路径菜单;没有可弹的项 → false。 */
export function popupTitlePathMenu(win: BrowserWindow, filePath: string): boolean {
  const entries = titlePathEntries(filePath);
  if (entries.length === 0) return false;
  if (process.env['CONTINUO_E2E'] === '1') {
    e2eHook().last = entries;
    return true;
  }
  // 文件 / 目录名里的 & 转义(原生菜单标签把单个 & 当助记符吞掉,见 menu-mnemonic;VSCode 原生右键菜单
  // contextmenuService.ts 的每个标签同样经 unmnemonicLabel,provideCustomTitleContextMenu 的路径项走它)
  Menu.buildFromTemplate(
    entries.map((e) => ({ label: unmnemonicLabel(e.label), click: () => shell.showItemInFolder(e.reveal) })),
  ).popup({ window: win });
  return true;
}
