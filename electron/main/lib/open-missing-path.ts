// macOS open-file(拖到 Dock 图标 / Dock 菜单与系统「最近使用」项)的路径判定与「路径不存在」处理。
// 照 VSCode windowsMainService:doExtractPathsFromAPI 对不存在的路径弹「路径不存在」(info,只有「确定」),
// doResolveFilePath 的 stat 失败分支 workspacesHistoryMainService.removeRecentlyOpened —— 从最近打开移除。
// BDD: src/__tests__/macos-native-integration/(第 3 条)
import type { MessageBoxOptions } from 'electron';
import type { MainT } from '../i18n';
import { revealInvisibleChars } from '../../shared/reveal-invisible-chars';

/** directory = 开窗;missing = 路径不存在;other = 文件 / 无权限 / 其它 stat 失败(照旧静默跳过)。 */
export type OpenPathKind = 'directory' | 'missing' | 'other';

/**
 * 只有 ENOENT / ENOTDIR(某级父路径是文件)算不存在。EACCES / EPERM、失联网络盘(ETIMEDOUT 等)、目录判定闸排队超时
 * 不算 —— 路径可能还在,不能据此从最近打开移除(VSCode 对任何 stat 失败都移除,这里收窄)。
 */
export async function probeOpenPath(
  stat: (p: string) => Promise<{ isDirectory(): boolean }>,
  p: string,
): Promise<OpenPathKind> {
  try {
    return (await stat(p)).isDirectory() ? 'directory' : 'other';
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'other';
  }
}

export interface MissingOpenPathDeps {
  readonly t: MainT;
  /** 从「最近打开」移除(同 explorer:remove-recent:锁内改盘、广播、同步系统最近列表)。 */
  readonly removeRecent: (p: string) => Promise<void>;
  readonly showMessageBox: (options: MessageBoxOptions) => Promise<unknown>;
}

/** 路径不存在:先从最近打开移除(失败只记日志),再提示(文案同 ⌃R 选到已删除最近项的确认框标题)。不开窗口。 */
export async function reportMissingOpenPath(p: string, deps: MissingOpenPathDeps): Promise<void> {
  try {
    await deps.removeRecent(p);
  } catch (err) {
    console.warn('[open-file] remove missing path from recent failed', err);
  }
  await deps.showMessageBox({
    type: 'info',
    buttons: [deps.t('common.ok')],
    defaultId: 0,
    noLink: true,
    // 路径里的换行 / 双向控制字符可见化(同关窗确认框的文件名)
    message: deps.t('panels.explorer.recent_missing.title', { path: revealInvisibleChars(p) }),
  });
}
