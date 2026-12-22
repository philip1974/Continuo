// BDD: macos-native-integration 第 5 条 —— terminal.integrated.confirmOnExit(照 VSCode:never 默认 / always / hasChildProcesses):
// 关窗 / 退出前按设置确认,确认框列出终端名与运行中的程序,默认与 Esc 都是取消;设置项三语、默认 never。见同目录 README。
import { describe, expect, it, vi } from 'vitest';
import {
  confirmTerminalsOnExit,
  TERMINAL_EXIT_CANCEL_ID,
  TERMINAL_EXIT_MAX_NAMES,
  TERMINAL_EXIT_TERMINATE_ID,
  terminalExitConfirmOptions,
  terminalsToConfirm,
  type ExitTerminal,
} from '../../../electron/main/lib/terminal-exit-confirm';
import {
  parseTerminalConfirmOnExit,
  TERMINAL_CONFIRM_ON_EXIT_ID,
  TERMINAL_CONFIRM_ON_EXIT_VALUES,
} from '../../../electron/shared/terminal-confirm-on-exit';
import { TERMINAL_CONFIRM_ON_EXIT } from '@/plugins/settings/core-setting-specs';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const t = (key: string, params?: Record<string, unknown>): string =>
  params ? `${key}${JSON.stringify(params)}` : key;
const shellOnly: ExitTerminal = { title: 'Terminal 1', process: null };
const running: ExitTerminal = { title: 'Terminal 2', process: 'sleep' };

describe('按设置挑出要确认的终端', () => {
  it('never → 不确认;always → 全部;hasChildProcesses → 只有运行 shell 以外程序的', () => {
    expect(terminalsToConfirm('never', [shellOnly, running])).toEqual([]);
    expect(terminalsToConfirm('always', [shellOnly, running])).toEqual([shellOnly, running]);
    expect(terminalsToConfirm('hasChildProcesses', [shellOnly, running])).toEqual([running]);
    expect(terminalsToConfirm('hasChildProcesses', [shellOnly])).toEqual([]);
  });

  it('设置值:缺省 / 非法 → never(默认行为不变)', () => {
    expect(parseTerminalConfirmOnExit(undefined)).toBe('never');
    expect(parseTerminalConfirmOnExit('bogus')).toBe('never');
    expect(parseTerminalConfirmOnExit('hasChildProcesses')).toBe('hasChildProcesses');
  });
});

describe('确认框', () => {
  it('单个 / 多个终端的标题照 VSCode;detail 列出终端名(运行中的程序名);默认与 Esc 都是取消', () => {
    const one = terminalExitConfirmOptions(t, [running]);
    expect(one.message).toBe('dialog.terminal_exit.message_one');
    expect(one.detail).toBe('dialog.terminal_exit.item_process{"title":"Terminal 2","process":"sleep"}');
    expect(one.buttons).toEqual(['panels.terminal.kill_confirm.confirm', 'common.cancel']);
    expect(one.defaultId).toBe(TERMINAL_EXIT_CANCEL_ID);
    expect(one.cancelId).toBe(TERMINAL_EXIT_CANCEL_ID);
    const two = terminalExitConfirmOptions(t, [shellOnly, running]);
    expect(two.message).toBe('dialog.terminal_exit.message_other{"count":2}');
    expect(two.detail!.split('\n')[0]).toBe('Terminal 1');
  });

  // 终端名可由 agent(MCP terminal_create_session 的 name)给、程序名由程序决定:换行能伪造确认文案,双向控制字符颠倒显示。
  // 同关窗确认框的文件名(revealInvisibleChars):换成「�」;ZWJ / ZWNJ(emoji 组合、波斯文)保留
  it('终端名 / 程序名里的换行与双向控制字符换成「�」,一个终端一行', () => {
    const opts = terminalExitConfirmOptions(t, [
      { title: 'a\n\nNo programs are running', process: null },
      { title: 'build\u202Egnp.sh', process: 'vi\u202Em' },
      { title: '\u{1F469}\u200D\u{1F4BB}', process: null },
    ]);
    expect(opts.detail!.split('\n')).toEqual([
      'a\uFFFD\uFFFDNo programs are running',
      'dialog.terminal_exit.item_process{"title":"build\uFFFDgnp.sh","process":"vi\uFFFDm"}',
      '\u{1F469}\u200D\u{1F4BB}',
    ]);
  });

  it(`超过 ${TERMINAL_EXIT_MAX_NAMES} 个只列前 ${TERMINAL_EXIT_MAX_NAMES} 个,其余合并`, () => {
    const many = Array.from({ length: TERMINAL_EXIT_MAX_NAMES + 3 }, (_, i) => ({ title: `T${i}`, process: null }));
    const lines = terminalExitConfirmOptions(t, many).detail!.split('\n');
    expect(lines).toHaveLength(TERMINAL_EXIT_MAX_NAMES + 1);
    expect(lines.at(-1)).toBe('dialog.terminal_exit.more_other{"count":3}');
  });

  it('不需要确认 → null(调用方同步继续);终止 → true;取消 / 对话框异常 → false', async () => {
    const show = vi.fn(async () => ({ response: TERMINAL_EXIT_TERMINATE_ID }));
    expect(confirmTerminalsOnExit('never', [running], t, show)).toBeNull();
    expect(confirmTerminalsOnExit('hasChildProcesses', [shellOnly], t, show)).toBeNull();
    expect(show).not.toHaveBeenCalled();
    expect(await confirmTerminalsOnExit('hasChildProcesses', [running], t, show)).toBe(true);
    show.mockResolvedValueOnce({ response: TERMINAL_EXIT_CANCEL_ID });
    expect(await confirmTerminalsOnExit('always', [shellOnly], t, show)).toBe(false);
    show.mockRejectedValueOnce(new Error('boom'));
    expect(await confirmTerminalsOnExit('always', [shellOnly], t, show)).toBe(false);
  });
});

describe('设置项', () => {
  it('id / 取值 / 默认照 VSCode,三语文案齐全', () => {
    expect(TERMINAL_CONFIRM_ON_EXIT.id).toBe('terminal.integrated.confirmOnExit');
    expect(TERMINAL_CONFIRM_ON_EXIT.id).toBe(TERMINAL_CONFIRM_ON_EXIT_ID);
    expect(TERMINAL_CONFIRM_ON_EXIT.default).toBe('never');
    expect(TERMINAL_CONFIRM_ON_EXIT.enum?.map((e) => e.value)).toEqual([...TERMINAL_CONFIRM_ON_EXIT_VALUES]);
    const keys = [
      TERMINAL_CONFIRM_ON_EXIT.titleKey!,
      TERMINAL_CONFIRM_ON_EXIT.descriptionKey!,
      ...(TERMINAL_CONFIRM_ON_EXIT.enum ?? []).map((e) => e.labelKey!),
      'dialog.terminal_exit.message_one',
      'dialog.terminal_exit.message_other',
      'dialog.terminal_exit.item_process',
      'dialog.terminal_exit.more_one',
      'dialog.terminal_exit.more_other',
    ];
    for (const catalog of [en, zh, ko] as Record<string, string>[]) {
      for (const key of keys) expect(catalog[key], key).toBeTruthy();
    }
  });
});
