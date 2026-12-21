/**
 * 截到至多 max 个 UTF-16 码元，不切开代理对：切点前一个是高位代理 → 少截一个(结果仍 ≤ max)。
 * 截断后会被显示 / 保存 / 发送的地方用(孤立的高位代理显示成 �,UTF-8 编码成 EF BF BD,部分客户端解码时报错)。
 */
export function sliceCodeUnits(s: string, max: number): string {
  if (s.length <= max) return s;
  const code = s.charCodeAt(max - 1);
  return s.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}
