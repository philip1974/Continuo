import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

// @codemirror/commands(6.10.3)的 insertNewlineAndIndent(回车)按 `\s` 认缩进与空白:行首的全角空格 / NBSP / U+FEFF 被当成缩进
// —— `　　中文段落` 行尾回车,新行补两个 ASCII 空格;只有全角空格的行上回车、光标前后的全角空格被删掉(用户的文字)。
// VSCode 的缩进只认空格与 tab(strings.getLeadingWhitespace;cursorTypeEditOperations.ts _enter),本仓库 ⌘] / Tab 也是这个口径
//(src/__tests__/editor-indentation/README.md)。构建期把这几处的 `\s` 换成空格 / tab。
// 升级 @codemirror/commands 后锚点对不上直接报错:先看上游是否已修(修了就删本插件),没修再按新产物调整锚点。

/** 逐字匹配一段上游产物(锚点为多行原文时用)。 */
function literal(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}

const PATCHES: readonly { readonly name: string; readonly anchor: RegExp; readonly replacement: string }[] = [
  {
    // 语言给不出缩进时沿用本行缩进
    name: 'fallbackIndent',
    anchor: /indent = countColumn\(\/\^\\s\*\/\.exec\(state\.doc\.lineAt\(from\)\.text\)\[0\], state\.tabSize\);/,
    replacement: 'indent = countColumn(/^[ \\t]*/.exec(state.doc.lineAt(from).text)[0], state.tabSize);',
  },
  {
    // 光标后的空白并进换行:只在光标前也全是空白(光标在行首缩进里)时。行中间回车,光标后的空格留在新行(VSCode _enter 只在
    // 光标位于行首空白内时把范围延到首个非空白;此前 `key|   value` 回车后 value 前的空格被吞掉)
    // 光标紧跟在左括号后、空白后紧跟右括号(`{|  }`)照旧并进换行(并由 spaceBeforeCursorBrackets 拆成三行),右括号行不带着空格。别的位置(`[1,|  ]`、字符串里的
    // `"a|  )"`)空格保留
    name: 'trailingSpace',
    anchor: /while \(to < line\.to && \/\\s\/\.test\(line\.text\[to - line\.from\]\)\)/,
    replacement:
      'while (to < line.to && /[ \\t]/.test(line.text[to - line.from]) && (!/[^ \\t]/.test(line.text.slice(0, from - line.from)) || (/[(\\[{]/.test(line.text.charAt(from - line.from - 1)) && /^[ \\t]*[)\\]}]/.test(line.text.slice(to - line.from)) && !continuoNonCodeAt(state, from - 1))))',
  },
  {
    // 光标前只有空白 → 整段删掉(行内偏移 from - line.from;上游 slice(0, from) 用的是文档绝对位置,非首行截进光标后的文字)。
    // 不限列数(上游只看前 100 列,更深的缩进里回车原行留下尾随空白;VSCode _enter 不限)
    name: 'blankBefore',
    anchor: /else if \(from > line\.from && from < line\.from \+ 100 && !\/\\S\/\.test\(line\.text\.slice\(0, from\)\)\)/,
    replacement: 'else if (from > line.from && !/[^ \\t]/.test(line.text.slice(0, from - line.from)))',
  },
  {
    // 光标在行首缩进里(其后还有文字)回车:记下原来的列,新行光标不越过它(VSCode _enter 在光标位于首个非空白之前时
    // ReplaceCommandWithOffsetCursorState,offset = min(原列 − 新缩进长度, 0))
    name: 'enterKeepsColumnCapture',
    anchor: literal('let explode = !atEof && from == to && isBetweenBrackets(state, from);'),
    replacement:
      'let explode = !atEof && from == to && isBetweenBrackets(state, from);\n' +
      '            let continuoCol = !atEof && !explode && to <= line.to && !/[^ \\t]/.test(line.text.slice(0, to - line.from)) &&\n' +
      '                /[^ \\t]/.test(line.text.slice(to - line.from)) ? countColumn(line.text.slice(0, to - line.from), state.tabSize) : -1;',
  },
  {
    // 原来的可视列(VSCode visibleColumnFromColumn)落到新缩进里:走到可视列不小于它的第一个字符边界(缩进用 tab 时即 ceil(列 / tabSize) 个 tab)
    name: 'enterKeepsColumnApply',
    anchor: literal('range: EditorSelection.cursor(from + 1 + insert[1].length) };'),
    replacement:
      'range: EditorSelection.cursor(from + 1 + (continuoCol >= 0 ? (() => { let s = insert[1], i = 0, c = 0;\n' +
      '                    while (i < s.length && c < continuoCol) { c = s[i] == "\\t" ? c + state.tabSize - c % state.tabSize : c + 1; i++; }\n' +
      '                    return i; })() : insert[1].length)) };',
  },
  {
    // 光标在一对括号之间:右括号行沿用本行缩进(上游 cx.lineIndent 同样按 `\s`)
    name: 'explodeIndent',
    anchor: /insert\.push\(indentString\(state, cx\.lineIndent\(line\.from, -1\)\)\);/,
    replacement: 'insert.push(indentString(state, countColumn(/^[ \\t]*/.exec(line.text)[0], state.tabSize)));',
  },
  {
    // 光标在一对括号之间、左括号后隔着空格 / tab(`a ( |)`、`f() { |}`):上游文本判断只认紧贴的 `()`,语法树判断在纯文本 / Shell /
    // Markdown 这类语言里认不出 → 右括号跟着光标落到缩进过的新行。VSCode OnEnterSupport 括号规则(左括号后只有空白、光标后是右括号)
    // → 拆成三行(右括号前也可隔着空白);左括号后 / 右括号前的空白同语法树判断一并去掉。字符串 / 注释 / 正则里的括号不算
    //(含 HTML / XML / JSX 引号属性值、YAML 引号字符串、Java 文本块;Vue 的 :b="…" ScriptAttributeValue 是表达式不算)
    //(VSCode getEnterAction 经 IndentationContextProcessor 去掉这些记号里的括号)
    name: 'spaceBeforeCursorBrackets',
    anchor: /if \(\/\\\(\\\)\|\\\[\\\]\|\\\{\\\}\/\.test\(state\.sliceDoc\(pos - 1, pos \+ 1\)\)\)\s*return \{ from: pos, to: pos \};/,
    replacement:
      'if (/\\(\\)|\\[\\]|\\{\\}/.test(state.sliceDoc(pos - 1, pos + 1)) && !continuoNonCodeAt(state, pos - 1))\n        return { from: pos, to: pos };\n' +
      '    { let line = state.doc.lineAt(pos), m = /([(\\[{])[ \\t]*$/.exec(line.text.slice(0, pos - line.from)),\n' +
      '        n = /^[ \\t]*([)\\]}])/.exec(line.text.slice(pos - line.from)), open = pos - m?.[0].length;\n' +
      '      if (m && n && n[1] == { "(": ")", "[": "]", "{": "}" }[m[1]] && !continuoNonCodeAt(state, open))\n' +
      '        return { from: open + 1, to: pos + n[0].length - 1 }; }',
  },
  {
    // Home / ⇧Home / mac ⌘←(moveByLineBoundary 向后):上游按 `\s` 认缩进且只看前 100 字符 —— 只有空白的行从第 1 列跳到行尾、
    // 全角空格 / NBSP 当缩进、超过 100 列的缩进停在中间。VSCode moveToBeginningOfLine 的首个非空白列(strings.firstNonWhitespaceIndex)
    // 只认空格 / tab,整行空白时是第 1 列
    name: 'homeFirstNonWhitespace',
    anchor: /let space = \/\^\\s\*\/\.exec\(view\.state\.sliceDoc\(line\.from, Math\.min\(line\.from \+ 100, line\.to\)\)\)\[0\]\.length;/,
    replacement:
      'let space = 0;\n' +
      '        while (line.from + space < line.to && /[ \\t]/.test(view.state.sliceDoc(line.from + space, line.from + space + 1))) space++;\n' +
      '        if (line.from + space == line.to) space = 0;',
  },
  {
    // 上面几处「括号在字符串 / 注释 / 正则里不算」共用的判断:项目经语言数据 continuoNonCodeAt 提供(与转到括号 / 括号着色同一口径,
    // codemirror-non-code isNonCodeAt + YAML 标量,见 codemirror-language-config bracketEnterIndent);没挂(Markdown 代码块等)按节点名兜底
    name: 'nonCodeAt',
    anchor: /function isBetweenBrackets\(state, pos\) \{/,
    replacement:
      'function continuoNonCodeAt(state, pos) {\n' +
      '    let f = state.languageDataAt("continuoNonCodeAt", pos)[0];\n' +
      '    if (f) return f(state, pos);\n' +
      '    for (let x = syntaxTree(state).resolveInner(pos, 1); x; x = x.parent) {\n' +
      '        if (/interpolation/i.test(x.name)) return false;\n' +
      '        if (/string|comment|regexp|(?<!script)attributevalue|quotedliteral|textblock/i.test(x.name)) return true;\n' +
      '    }\n' +
      '    return false;\n' +
      '}\n' +
      'function isBetweenBrackets(state, pos) {',
  },
  {
    // ⌫ 在行首空白里:上游光标前是 tab 只删这个 tab、只在前 200 列内按缩进单位删。VSCode DeleteOperations.getDeleteLeftRange
    //(useTabStops):按可视列删到 prevIndentTabStop(col, indentSize),再按 columnFromVisibleColumn 就近换回字符位置,不限列数
    name: 'deleteLeftTabStop',
    anchor: literal(
      'if (byIndentUnit && !forward && pos > line.from && pos < line.from + 200 &&\n' +
        '        !/[^ \\t]/.test(before = line.text.slice(0, pos - line.from))) {\n' +
        '        if (before[before.length - 1] == "\\t")\n' +
        '            return pos - 1;\n' +
        '        let col = countColumn(before, state.tabSize), drop = col % getIndentUnit(state) || getIndentUnit(state);\n' +
        '        for (let i = 0; i < drop && before[before.length - 1 - i] == " "; i++)\n' +
        '            pos--;\n' +
        '        targetPos = pos;\n' +
        '    }',
    ),
    replacement:
      'if (byIndentUnit && !forward && pos > line.from &&\n' +
      '        !/[^ \\t]/.test(before = line.text.slice(0, pos - line.from))) {\n' +
      '        let col = countColumn(before, state.tabSize), unit = getIndentUnit(state), to = Math.max(0, col - 1 - (col - 1) % unit), v = 0, i = 0;\n' +
      '        for (; i < before.length; i++) {\n' +
      '            let next = before[i] == "\\t" ? v + state.tabSize - v % state.tabSize : v + 1;\n' +
      '            if (next > to) { if (next - to < to - v) i++; break; }\n' +
      '            v = next;\n' +
      '        }\n' +
      '        targetPos = line.from + i;\n' +
      '    }',
  },
  {
    // ⌫ 删字符:上游向左按字形簇删(带肤色的 👍🏽 只删修饰符、ZWJ 家庭整串删、两个区域旗帜字母一起删)。VSCode strings.getLeftDeleteOffset:
    // 跳过肤色修饰符 / FE0F / 20E3 后是 emoji 基字符 → 删到它(连带前面一个 ZWJ),否则只删一个码点
    name: 'deleteLeftEmoji',
    anchor: literal(
      '        targetPos = findClusterBreak(line.text, pos - line.from, forward, forward) + line.from;\n' +
        '        if (targetPos == pos && line.number != (forward ? state.doc.lines : 1))\n' +
        '            targetPos += forward ? 1 : -1;\n' +
        '        else if (!forward && /[\\ufe00-\\ufe0f]/.test(line.text.slice(targetPos - line.from, pos - line.from)))\n' +
        '            targetPos = findClusterBreak(line.text, targetPos - line.from, false, false) + line.from;',
    ),
    replacement:
      '        targetPos = (forward ? continuoRightDeleteOffset(line.text, pos - line.from) : continuoLeftDeleteOffset(line.text, pos - line.from)) + line.from;\n' +
      '        if (targetPos == pos && line.number != (forward ? state.doc.lines : 1))\n' +
      '            targetPos += forward ? 1 : -1;',
  },
  {
    name: 'leftDeleteOffset',
    anchor: /const deleteByChar = \(target, forward, byIndentUnit\) => /,
    replacement:
      // ⌦ 删整个字形簇(VSCode deleteRight → strings.nextCharLength 按 UAX #29:元音附标 / 前置字符 / 谚文组合字母不断开;
      // CodeMirror findClusterBreak 只认 Extend / ZWJ / 旗帜,会拆开 `कि`、`กำ`、谚文组合字母)
      'let continuoGraphemes = typeof Intl == "object" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;\n' +
      'function continuoRightDeleteOffset(text, off) {\n' +
      '    let cm = findClusterBreak(text, off, true, true);\n' +
      '    if (!continuoGraphemes || cm == off) return cm;\n' +
      '    let first = continuoGraphemes.segment(text.slice(off, off + 256))[Symbol.iterator]().next().value;\n' +
      // Unicode 15.1 的 GB9c 把「辅音 + virama + 辅音」连成一簇(ICU 74+);VSCode 不实现它,virama 后的辅音另起一簇
      '    if (!first) return cm;\n' +
      '    let conjunct = /[\\u094D\\u09CD\\u0ACD\\u0B4D\\u0C4D\\u0D4D]\\u200D?(?=\\p{L})/u.exec(first.segment);\n' +
      '    return Math.max(cm, off + (conjunct ? conjunct.index + conjunct[0].length : first.segment.length));\n' +
      '}\n' +
      'function continuoLeftDeleteOffset(text, off) {\n' +
      '    if (off == 0) return 0;\n' +
      '    let prev = (o) => o >= 2 && /[\\udc00-\\udfff]/.test(text[o - 1]) && /[\\ud800-\\udbff]/.test(text[o - 2]) ? o - 2 : o - 1;\n' +
      '    let one = prev(off), at = one, c = text.codePointAt(at);\n' +
      '    while ((c >= 0x1F3FB && c <= 0x1F3FF) || c == 0xFE0F || c == 0x20E3) {\n' +
      '        if (at == 0) return one;\n' +
      '        at = prev(at); c = text.codePointAt(at);\n' +
      '    }\n' +
      '    if (!((c >= 0x1F1E6 && c <= 0x1F1FF) || c == 8986 || c == 8987 || c == 9200 || c == 9203 || (c >= 9728 && c <= 10175) ||\n' +
      '        c == 11088 || c == 11093 || (c >= 127744 && c <= 128591) || (c >= 128640 && c <= 128764) || (c >= 128992 && c <= 129008) ||\n' +
      '        (c >= 129280 && c <= 129535) || (c >= 129648 && c <= 129782))) return one;\n' +
      '    if (at > 0 && text.charCodeAt(prev(at)) == 0x200D) at = prev(at);\n' +
      '    return at;\n' +
      '}\n' +
      'const deleteByChar = (target, forward, byIndentUnit) => ',
  },
];

export function patchNewlineAndIndent(code: string): string {
  let out = code;
  for (const p of PATCHES) {
    const hits = out.match(new RegExp(p.anchor.source, 'g'))?.length ?? 0;
    if (hits !== 1) {
      throw new Error(`[codemirror-commands] @codemirror/commands 产物里 ${p.name} 锚点命中 ${hits} 次(应为 1),补丁需重新评估`);
    }
    out = out.replace(p.anchor, p.replacement);
  }
  return out;
}

// renderer 与 vitest 解析 `@codemirror/commands` 都走 exports 的 import 入口(dist/index.js)。
const COMMANDS_BUNDLE = /[\\/]@codemirror[\\/]commands[\\/]dist[\\/]index\.js$/;

/** renderer 构建(rollup)与 vitest(codemirror-patched project,@codemirror/* 整组 inline)用。 */
export function codemirrorCommandsPlugin(): Plugin {
  return {
    name: 'continuo:codemirror-commands',
    enforce: 'pre',
    transform(code, id) {
      if (!COMMANDS_BUNDLE.test(id.split('?')[0]!)) return null;
      return { code: patchNewlineAndIndent(code), map: null };
    },
  };
}

/** dev 预打包(optimizeDeps 走 esbuild,绕过 vite transform)用。 */
export function codemirrorCommandsEsbuildPlugin() {
  return {
    name: 'continuo:codemirror-commands',
    setup(build: { onLoad: (o: { filter: RegExp }, cb: (a: { path: string }) => Promise<{ contents: string; loader: 'js' }>) => void }) {
      build.onLoad({ filter: COMMANDS_BUNDLE }, async ({ path }) => ({
        contents: patchNewlineAndIndent(await readFile(path, 'utf-8')),
        loader: 'js',
      }));
    },
  };
}
