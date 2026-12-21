// 去掉文本里的 ANSI 转义序列(CSI `ESC [ … final`;字符串序列 OSC / DCS / APC / PM / SOS `ESC ] P _ ^ X … ESC \`,BEL 只终结 OSC(xterm 同)
// 连同载荷;其余 `ESC [中间字节] final`,如 `ESC ( B`、`ESC 7`、`ESC =`)。调试控制台与
// debug.read_output 显示纯文本(被调试程序经 outputCapture:'std' 写到 stdout 的颜色码等不再显示成乱码)。

const ANSI_PATTERN =
  // eslint-disable-next-line no-control-regex
  /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[P_^X][^\u001b]*(?:\u001b\\)?|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[ -/]*[0-~]|\u009b[0-?]*[ -/]*[@-~]/g;

export function stripAnsi(text: string): string {
  return text.includes('\u001b') || text.includes('\u009b') ? text.replace(ANSI_PATTERN, '') : text;
}
