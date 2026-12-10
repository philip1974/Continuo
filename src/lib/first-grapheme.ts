// 首字头像 / 首字占位:取首个非空白的完整字素(用户感知的一个字符)。`charAt(0)` 对 emoji 等增补平面字符只取高代理(显示乱码),
// 对组合字符只取基字符,名称以空格开头时取到空白。全为空白 / 空串 → ''(调用方给占位)。

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function firstGrapheme(text: string): string {
  for (const { segment } of graphemes.segment(text.trimStart())) return segment;
  return '';
}
