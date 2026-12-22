// 终端 URL 链接的匹配正则(交给 @xterm/addon-web-links 的 urlRegex)。在 addon 默认正则(strictUrlRegex)上补两点,对齐 VSCode
// 终端用的编辑器 LinkComputer:
// - 中日韩全角标点(、。，：；（）「」… VSCode FORCE_TERMINATION_CHARACTERS)不算 URL 字符:`见 https://a.com/x。` 不把 `。` 带进链接;
// - 成对的半角括号算 URL 的一部分(`…/Python_(programming_language)`;VSCode 只在 `)` 没有配对的 `(` 时截止),不配对的仍截止;
// - 中间的 `!` `*` 是 URL 字符(`#!/x`、`x*y`;VSCode LinkComputer 同),结尾的 `;` 不算(句末分号;VSCode CANNOT_END_WITH_CHARACTERS)。
//   `'` 仍截止(VSCode 只在链接前是 `"` / 反引号时放行;放行会把 `'https://a.com/x';echo` 连成一个链接)。
// - 成对的方括号 / 花括号同样算 URL 的一部分(`…/x[1]`、`…/{id}`、`http://[::1]`;VSCode hasOpenSquareBracket / hasOpenCurlyBracket),
//   结尾只排除 `. , ; :`(VSCode CANNOT_END_WITH_CHARACTERS):`…/Yahoo!`、`…?`、`…~` 的末字符保留。此前截掉,打开的是另一个地址。
// BDD: src/__tests__/terminal-url-links/

export const CJK_TERMINATORS = '、。｡､，．：；‘’〈〉「」『』〔〕（）［］｛｝｢｣｀～…';
const BODY = `[^\\s"'()[\\]{}|\\\\^<>\`${CJK_TERMINATORS}]`;
const END = `[^\\s"':;,.{}|\\\\^\\[\\]\`()<>${CJK_TERMINATORS}]`;
const INSIDE = `[^\\s"'()[\\]{}<>\`${CJK_TERMINATORS}]*`;
const PAIRED = `\\(${INSIDE}\\)|\\[${INSIDE}\\]|\\{${INSIDE}\\}`;

export const TERMINAL_URL_REGEX = new RegExp(`(https?|HTTPS?):[/]{2}(?:${BODY}|${PAIRED})*(?:${END}|${PAIRED})`);
