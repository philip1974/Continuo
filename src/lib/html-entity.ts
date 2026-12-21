// HTML 字符引用(`&amp;` / `&eacute;` / `&#233;` / `&#xE9;`)解码,同 CommonMark(micromark / markdown-it 按完整 HTML5 实体表)。
// 命名实体用 DOM 解码(同 decode-named-character-reference 的浏览器实现,不另带两千多项的表);无 DOM(node 环境的单测)
// 只认最常见的几个。

const COMMON: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

let element: HTMLElement | null = null;

function decodeNamed(name: string): string | null {
  const common = COMMON[name];
  if (common !== undefined) return common;
  if (typeof document === 'undefined' || !/^[A-Za-z][A-Za-z0-9]*$/.test(name)) return null;
  element ??= document.createElement('i');
  const ref = `&${name};`;
  element.innerHTML = ref;
  const ch = element.textContent ?? ref;
  // `&notit;` 被解析成 `¬it;`(不带分号的旧实体):没整段吃掉 → 不是合法实体(同 decode-named-character-reference)
  if (ch === ref || (ch.charCodeAt(ch.length - 1) === 59 && name !== 'semi')) return null;
  return ch;
}

/** 一个字符引用(含 `&` 与 `;`)→ 字符;不是合法引用 → 原样。码点 0 与代理码点 → U+FFFD(CommonMark)。 */
export function decodeHtmlEntity(raw: string): string {
  const body = raw.slice(1, -1);
  if (body.startsWith('#')) {
    const hex = body[1] === 'x' || body[1] === 'X';
    const digits = body.slice(hex ? 2 : 1);
    if (!(hex ? /^[0-9A-Fa-f]{1,6}$/ : /^[0-9]{1,7}$/).test(digits)) return raw;
    const code = parseInt(digits, hex ? 16 : 10);
    if (code > 0x10ffff) return '\uFFFD';
    return code === 0 || (code >= 0xd800 && code <= 0xdfff) ? '\uFFFD' : String.fromCodePoint(code);
  }
  return decodeNamed(body) ?? raw;
}

/** 文本里的所有字符引用解码(CommonMark 链接目标 / 标题文字)。 */
export const HTML_ENTITY_RE = /&(?:#[xX][0-9A-Fa-f]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{0,31});/g;
