// 设置项 terminal.integrated.confirmOnExit(VSCode terminalConfiguration.ts 同名,同枚举与默认 never):关闭窗口 / 退出应用前,
// 有终端会话时是否确认。renderer 的设置项定义(core-setting-specs)与 main 的退出 / 关窗确认(读用户设置记录)共用这里的 id 与取值。
// BDD: src/__tests__/macos-native-integration/
export const TERMINAL_CONFIRM_ON_EXIT_ID = 'terminal.integrated.confirmOnExit';
export const TERMINAL_CONFIRM_ON_EXIT_VALUES = ['never', 'always', 'hasChildProcesses'] as const;
export type TerminalConfirmOnExit = (typeof TERMINAL_CONFIRM_ON_EXIT_VALUES)[number];
export const TERMINAL_CONFIRM_ON_EXIT_DEFAULT: TerminalConfirmOnExit = 'never';

/** 存储值 → 取值(缺省 / 非法 → 默认 never)。 */
export function parseTerminalConfirmOnExit(value: unknown): TerminalConfirmOnExit {
  return (TERMINAL_CONFIRM_ON_EXIT_VALUES as readonly unknown[]).includes(value)
    ? (value as TerminalConfirmOnExit)
    : TERMINAL_CONFIRM_ON_EXIT_DEFAULT;
}
