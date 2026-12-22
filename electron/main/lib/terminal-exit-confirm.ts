// 关闭窗口 / 退出应用前的终端确认(VSCode terminal.integrated.confirmOnExit,terminalService._onBeforeShutdownAsync):
// never(默认)→ 不确认;always → 有终端会话就确认;hasChildProcesses → 有终端在运行 shell 以外的程序才确认。
// 确认框:标题照 VSCode(「是否要终止活动终端会话?」/「…{n} 个活动终端会话?」),detail 逐行列出终端名(运行中的程序名);
// 按钮「终止」/「取消」,默认与 Esc 都是取消(误按回车不杀进程)。
// BDD: src/__tests__/macos-native-integration/
import type { MessageBoxOptions } from 'electron';
import type { MainT } from '../i18n';
import type { TerminalConfirmOnExit } from '../../shared/terminal-confirm-on-exit';
import { revealInvisibleChars } from '../../shared/reveal-invisible-chars';

export interface ExitTerminal {
  /** 显示名(用户命名 / 本地化默认名)。 */
  readonly title: string;
  /** shell 以外正在运行的前台程序名;只有 shell → null。 */
  readonly process: string | null;
}

/** 确认框最多逐行列出的终端数(其余合并成「…另有 N 个」)。 */
export const TERMINAL_EXIT_MAX_NAMES = 10;
export const TERMINAL_EXIT_TERMINATE_ID = 0;
export const TERMINAL_EXIT_CANCEL_ID = 1;

/** 按设置挑出需要确认的终端(空 = 不确认)。 */
export function terminalsToConfirm(mode: TerminalConfirmOnExit, terminals: readonly ExitTerminal[]): readonly ExitTerminal[] {
  if (mode === 'always') return terminals;
  if (mode === 'hasChildProcesses') return terminals.filter((term) => term.process !== null);
  return [];
}

export function terminalExitConfirmOptions(
  t: MainT,
  terminals: readonly ExitTerminal[],
): MessageBoxOptions & { buttons: string[] } {
  const lines = terminals
    .slice(0, TERMINAL_EXIT_MAX_NAMES)
    .map((term) => {
      // 终端名可由 agent 给(MCP terminal_create_session name)、程序名由程序决定:换行 / 双向控制字符可见化(同关窗确认框的
      // 文件名),不伪造确认文案、不颠倒显示;ZWJ / ZWNJ 保留
      const title = revealInvisibleChars(term.title);
      return term.process === null
        ? title
        : t('dialog.terminal_exit.item_process', { title, process: revealInvisibleChars(term.process) });
    });
  const more = terminals.length - lines.length;
  // 单复数按 en 规则选 key(zh / ko 两条同文;同 dirty-close-confirm)
  if (more > 0) lines.push(t(more === 1 ? 'dialog.terminal_exit.more_one' : 'dialog.terminal_exit.more_other', { count: more }));
  return {
    type: 'warning',
    message:
      terminals.length === 1
        ? t('dialog.terminal_exit.message_one')
        : t('dialog.terminal_exit.message_other', { count: terminals.length }),
    detail: lines.join('\n'),
    buttons: [t('panels.terminal.kill_confirm.confirm'), t('common.cancel')],
    defaultId: TERMINAL_EXIT_CANCEL_ID,
    cancelId: TERMINAL_EXIT_CANCEL_ID,
    noLink: true,
  };
}

/**
 * 需要确认 → 弹框,返回是否继续关闭 / 退出;不需要 → null(调用方同步继续,不进 await)。对话框异常按取消(宁可不退也不误杀)。
 */
export function confirmTerminalsOnExit(
  mode: TerminalConfirmOnExit,
  terminals: readonly ExitTerminal[],
  t: MainT,
  showMessageBox: (options: MessageBoxOptions) => Promise<{ response: number }>,
): Promise<boolean> | null {
  const list = terminalsToConfirm(mode, terminals);
  if (list.length === 0) return null;
  return showMessageBox(terminalExitConfirmOptions(t, list)).then(
    (r) => r.response === TERMINAL_EXIT_TERMINATE_ID,
    () => false,
  );
}
