// 终端 URL 链接的匹配正则(交给 @xterm/addon-web-links 的 urlRegex)。在 addon 默认正则(strictUrlRegex)上补两点,对齐 VSCode
// 终端用的编辑器 LinkComputer:
// - 中日韩全角标点(、。，：；（）「」… VSCode FORCE_TERMINATION_CHARACTERS)不算 URL 字符:`见 https://a.com/x。` 不把 `。` 带进链接;
// - 成对的半角括号算 URL 的一部分(`…/Python_(programming_language)`;VSCode 只在 `)` 没有配对的 `(` 时截止),不配对的仍截止;
// - 中间的 `'` `!` `*` 是 URL 字符(`…/Conway's_Game_of_Life`、`#!/x`、`x*y`;VSCode LinkComputer 同),结尾的 `'` 与 `;` 不算
//  (引号括起的 URL、句末分号;VSCode CANNOT_END_WITH_CHARACTERS 含 `;`)。
// BDD: src/__tests__/terminal-url-links/

const CJK_TERMINATORS = '、。｡､，．：；‘’〈〉「」『』〔〕（）［］｛｝｢｣｀～…';
const BODY = `[^\\s"(){}|\\\\^<>\`${CJK_TERMINATORS}]`;
const END = `[^\\s"':;,.!?{}|\\\\^~\\[\\]\`()<>${CJK_TERMINATORS}]`;
const PARENS = `\\([^\\s"'()<>\`${CJK_TERMINATORS}]*\\)`;

export const TERMINAL_URL_REGEX = new RegExp(`(https?|HTTPS?):[/]{2}(?:${BODY}|${PARENS})*(?:${END}|${PARENS})`);
