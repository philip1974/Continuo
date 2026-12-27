/**
 * 解析从磁盘读到的 JSON 文本：先去掉开头的 UTF-8 BOM(Windows 记事本等编辑器保存时会加;Node `require` 读 JSON、VSCode 读
 * settings.json 同样先去 BOM)。否则 JSON.parse 抛错，手改过的设置 / 快捷键文件被当成损坏移走并以空记录覆盖。
 */
export function parseJsonText(text: string): unknown {
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}

/**
 * 按 JSONC 解析(VSCode settings.json / keybindings.json 的格式):去掉字符串之外的 `//` / `/* *\/` 注释与 `}` / `]` 前的尾逗号,
 * 再按 parseJsonText 解析。用户手改的设置文件带注释或尾逗号时，否则整份当成损坏移走、以空记录覆盖。仍不合法照样抛。
 */
export function parseJsoncText(text: string): unknown {
  return parseJsonText(stripJsonc(text));
}

/** 去掉 BOM、注释后只剩空白(空文件 / 只写了注释):VSCode 把这种 settings.json 当 {}。 */
export function isBlankJsonc(text: string): boolean {
  const state = { unclosedComment: false };
  const rest = stripJsonc(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, state);
  // 未闭合的块注释(`/* x` 少打了 `/`)吃掉了其后的全部内容:不是空文件,按损坏隔离留证(否则下次修改整份覆盖)
  return !state.unclosedComment && rest.trim() === '';
}

/** VSCode jsonc 扫描器(base/common/json.ts isWhitespace / isLineBreak)算空白、而 JSON.parse 不认的字符。 */
const JSONC_EXTRA_WHITESPACE = /[\v\f\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]/;
/** 行注释在这些字符处结束(VSCode isLineBreak)。 */
const JSONC_LINE_BREAK = /[\n\r\u2028\u2029]/;

function stripJsonc(src: string, state?: { unclosedComment: boolean }): string {
  let out = '';
  let i = 0;
  let pendingComma = -1; // out 里尚未确定去留的逗号位置
  const dropped: number[] = []; // 确定要抹掉的尾逗号位置(升序);最后一次性处理 —— 逐个重建整串是平方级(16 万个 ≈ 14 秒)
  while (i < src.length) {
    const c = src[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      pendingComma = -1;
      i = j + 1;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && !JSONC_LINE_BREAK.test(src[i]!)) i++;
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0 && state) state.unclosedComment = true;
      i = end < 0 ? src.length : end + 2;
      out += ' ';
    } else {
      if ((c === '}' || c === ']') && pendingComma >= 0) {
        dropped.push(pendingComma);
      }
      if (c === ',') pendingComma = out.length;
      else if (!/\s/.test(c) && !JSONC_EXTRA_WHITESPACE.test(c)) pendingComma = -1; // U+200B 不在 \s 里
      // JSON.parse 只认 ASCII 空白:VSCode jsonc 扫描器也算空白 / 换行的(全角空格、不换行空格、U+2028 等)换成空格
      out += JSONC_EXTRA_WHITESPACE.test(c) ? ' ' : c;
      i++;
    }
  }
  if (dropped.length === 0) return out;
  const parts: string[] = [];
  let prev = 0;
  for (const p of dropped) {
    parts.push(out.slice(prev, p), ' ');
    prev = p + 1;
  }
  parts.push(out.slice(prev));
  return parts.join('');
}
