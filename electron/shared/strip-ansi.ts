// 去掉文本里的 ANSI 转义序列(CSI `ESC [ … final`;字符串序列 OSC / DCS / APC / PM / SOS `ESC ] P _ ^ X … ESC \`,BEL 只终结 OSC(xterm 同)
// 连同载荷;其余 `ESC [中间字节] final`,如 `ESC ( B`、`ESC 7`、`ESC =`)。调试控制台与
// debug.read_output 显示纯文本(被调试程序经 outputCapture:'std' 写到 stdout 的颜色码等不再显示成乱码)。

// 字符串序列另由 CAN / SUB(取消,本身也不显示)与 8 位 ST 0x9C 终结,CSI 遇 CAN / SUB 同样取消;8 位 C1 引导符(CSI 0x9B、
// OSC 0x9D、DCS 0x90、SOS 0x98、PM 0x9E、APC 0x9F)同 ESC 引导的写法(xterm EscapeSequenceParser 同):否则
// `ESC ] 0;t CAN visible` 把后面的正文一直删到下一个 ESC、`0x9D 0;title BEL` 原样留下。
const ANSI_PATTERN =
  // eslint-disable-next-line no-control-regex
  /(?:\u001b\]|\u009d)[^\u0007\u001b\u0018\u001a\u009c]*(?:\u0007|\u001b\\|[\u0018\u001a\u009c])?|(?:\u001b[P_^X]|[\u0090\u0098\u009e\u009f])[^\u001b\u0018\u001a\u009c]*(?:\u001b\\|[\u0018\u001a\u009c])?|(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~\u0018\u001a]|\u001b[ -/]*[0-~]/g;

export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return /[\u001b\u0090\u0098\u009b\u009d\u009e\u009f]/.test(text) ? text.replace(ANSI_PATTERN, '') : text;
}
