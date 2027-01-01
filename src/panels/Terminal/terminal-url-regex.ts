// 终端 URL 链接的匹配正则(交给 @xterm/addon-web-links 的 urlRegex)。在 addon 默认正则(strictUrlRegex)上补两点,对齐 VSCode
// 终端用的编辑器 LinkComputer:
// - 中日韩全角标点(、。，：；（）「」… VSCode FORCE_TERMINATION_CHARACTERS)不算 URL 字符:`见 https://a.com/x。` 不把 `。` 带进链接;
// - 成对的半角括号算 URL 的一部分(`…/Python_(programming_language)`;VSCode 只在 `)` 没有配对的 `(` 时截止),不配对的仍截止;
// - 中间的 `!` `*` 是 URL 字符(`#!/x`、`x*y`;VSCode LinkComputer 同;链接前一个字符是 `*` 时 `*` 截止),结尾的 `;` 不算(句末分号;
//   VSCode CANNOT_END_WITH_CHARACTERS)。
//   `'` 仍截止(VSCode 只在链接前是 `"` / 反引号时放行;放行会把 `'https://a.com/x';echo` 连成一个链接)。
// - 成对的方括号 / 花括号同样算 URL 的一部分(`…/x[1]`、`…/{id}`、`http://[::1]`;VSCode hasOpenSquareBracket / hasOpenCurlyBracket),
//   结尾只排除 `. , ; :`(VSCode CANNOT_END_WITH_CHARACTERS):`…/Yahoo!`、`…?`、`…~` 的末字符保留。此前截掉,打开的是另一个地址。
// BDD: src/__tests__/terminal-url-links/

export const CJK_TERMINATORS = '、。｡､，．：；‘’〈〉「」『』〔〕（）［］｛｝｢｣｀～…';
// 中间不配对的 `[` 照常是 URL 字符(`…/q=[x`;VSCode LinkComputer 只在 `]` 前没有 `[` 时截止),不配对的 `]` 截止。
// PAIRED 须排在 BODY 前:BODY 也收 `[`,排在后面才能让 `…/x[1]` 先按成对吃进 `]`;结尾不能是的字符用后行断言排除(若写成
// 「…* 再接一个结尾字符」,行尾的 `…/x[1]` 会回溯成 `…/x[1`)
const BODY_CHAR = `[^\\s"'()\\]{}|\\\\^<>\`*${CJK_TERMINATORS}]`;
// `*` 是 URL 字符,但链接前一个字符是 `*` 时截止(VSCode LinkComputer:linkBeginChCode === Asterisk → ForceTermination;
// `**https://a.com/x**` 这类 Markdown 粗体不把结尾的 `**` 带进链接)。往回只扫本链接自己的字符(BODY_CHAR 与成对括号,不含 `*` 与截止字符):
// 越过上一个链接 / 标点会让同一行后面的 `https://b/y*z` 也在 `*` 截断,且每个 `*` 回扫整行(长 URL 二次方)

/** BODY 收、但不能作结尾的字符(VSCode CANNOT_END_WITH_CHARACTERS 加不配对的 `[`)。 */
const NOT_END = ':;,.\\[';
const INSIDE = `[^\\s"'()[\\]{}<>\`${CJK_TERMINATORS}]*`;
const PAIRED_FLAT = `\\(${INSIDE}\\)|\\[${INSIDE}\\]|\\{${INSIDE}\\}`;
// 括号里可再套一层成对括号(`…/[(x)]`;VSCode LinkComputer 各类括号分别计是否有未闭合的左括号)。各分支首字符互斥,不致回溯爆炸
// 套到 5 层(`https://a/(((x)))`;VSCode 见过左括号后不限层数。此前只套一层:三层起只识别出 `https://a/`,点开是另一个地址)
const pairedOf = (inner: string): string => `\\(${inner}\\)|\\[${inner}\\]|\\{${inner}\\}`;
let nestedPairs = PAIRED_FLAT;
for (let depth = 0; depth < 3; depth += 1) nestedPairs = pairedOf(`(?:${INSIDE.slice(0, -1)}|${nestedPairs})*`);
const NESTED = `(?:${INSIDE.slice(0, -1)}|${nestedPairs})*`;
const PAIRED = pairedOf(NESTED);
// 回扫越过成对括号(`**https://a/x[1]**`);不配对的括号仍停下(`(*https://a/b)https://c/d*e` 后一个链接不被前一个的 `*` 截断)
// 协议不分大小写(`Https://`、`hTTp://`;VSCode LinkComputer 的状态机大小写都收)
const SCHEME = '[hH][tT][tT][pP][sS]?';
const STAR = `(?<!\\*(?:${SCHEME}):[/]{2}(?:${BODY_CHAR}|${PAIRED})*)\\*`;
const BODY = `(?:${BODY_CHAR}|${STAR})`;

export const TERMINAL_URL_REGEX = new RegExp(`(${SCHEME}):[/]{2}(?:${PAIRED}|${BODY})+(?<![${NOT_END}])`);
