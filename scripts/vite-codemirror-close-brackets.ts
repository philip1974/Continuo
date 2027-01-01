import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

// @codemirror/autocomplete(6.20.1,最新 6.20.4 / main 同)的 closeBrackets:自动补上的右括号 / 引号记在 bracketState 里,
// 选区一变就只留主光标所在行的记录 → 多光标时其它光标那一行的记录被丢掉,在那里输入右引号 / 右括号不再跳过自动补上的那个,
// 而是再插一个(两行行尾各一光标输入 `"x";` → `"x";"`)。VSCode autoClosingOvertype 按每个光标各自判断。构建期修补产物:
// 记录保留所有光标所在行(Ported from @codemirror/autocomplete src/closebrackets.ts,MIT,© Marijn Haverbeke)。
// 见 src/__tests__/editor-close-brackets-multicursor/README.md。
// 另一处:deleteBracketPair(Backspace)只要光标夹在一对括号 / 引号中间就成对删除,连文件里本来就有的 `foo(|)` 也删成 `foo`。
// VSCode editor.autoClosingDelete 默认 auto(cursorDeleteOperations.ts isAutoClosingPairDelete):只删编辑器自动补上的那对 →
// 加上「光标后的字符在 bracketState 记录里」(上游 closedBracketAt)。见 src/__tests__/editor-auto-closing/README.md。
// 第三处:三引号(Python)收尾时一次越过整组,见 tripleOvertype。
// 第四处:单词字符后的反引号不闭合(标签模板),见 backtickAfterWord。
// 第五处:completeFromList 的单词只认 \w,见 completeFromListWord(按语言的单词字符)。
// 升级 @codemirror/autocomplete 后锚点对不上直接报错:先看上游是否已修(修了就删本插件),没修再按新产物调整锚点。

const PATCHES: readonly { readonly name: string; readonly anchor: RegExp; readonly replacement: string }[] = [
  {
    name: 'bracketState',
    anchor:
      /let line = tr\.state\.doc\.lineAt\(tr\.selection\.main\.head\);\s*value = value\.update\(\{ filter: from => from >= line\.from && from <= line\.to \}\);/,
    replacement:
      'let lines = tr.selection.ranges.map(r => tr.state.doc.lineAt(r.head));\n' +
      '            value = value.update({ filter: from => lines.some(line => from >= line.from && from <= line.to) });',
  },
  {
    name: 'deleteBracketPair',
    anchor: /if \(token == before && nextChar\(state\.doc, range\.head\) == closing\(codePointAt\(token, 0\)\)\)/,
    replacement:
      'if (token == before && nextChar(state.doc, range.head) == closing(codePointAt(token, 0)) && closedBracketAt(state, range.head))',
  },
  // —— 三引号(Python):键入引号越过自动补上的三引号时上游一次越过整组 → 手敲收尾的三个引号成了 5 个(第一个越过三个,后两个
  // 各插一个)。VSCode autoClosingOvertype 每次只越过一个 → 只越过一个,并把那组的后两个记成「三引号余下的」(tripleRest):
  // 可继续越过,但不算自动补上的一对 —— 退格不成对删(closedBracketAt 只认 closedBracket),所以越过一部分后退格只删光标前那个。
  // 只在光标后正是自动补上的那个(closedBracketAt)且整组还在时记:后面是用户原有的引号不记。以下几个补丁一起实现。
  {
    name: 'tripleRestDecl',
    anchor: /closedBracket\.startSide = 1;/,
    replacement:
      'closedBracket.startSide = 1;\n' +
      'const tripleRestEffect = StateEffect.define({\n' +
      '    map(value, mapping) {\n' +
      '        let mapped = mapping.mapPos(value, -1, MapMode.TrackAfter);\n' +
      '        return mapped == null ? undefined : mapped;\n' +
      '    }\n' +
      '});\n' +
      'const tripleRest = new class extends RangeValue {\n};\n' +
      'tripleRest.startSide = 1;\n' +
      'tripleRest.endSide = -1;\n' +
      'function tripleRestAt(state, pos) {\n' +
      '    let found = false;\n' +
      '    state.field(bracketState).between(pos, pos + 1, (from, _to, value) => {\n' +
      '        if (from == pos && value == tripleRest)\n' +
      '            found = true;\n' +
      '    });\n' +
      '    return found;\n' +
      '}',
  },
  {
    name: 'tripleRestField',
    anchor:
      /if \(effect\.is\(closeBracketEffect\)\)\s*value = value\.update\(\{ add: \[closedBracket\.range\(effect\.value, effect\.value \+ 1\)\] \}\);/,
    replacement:
      'if (effect.is(closeBracketEffect))\n' +
      '                value = value.update({ add: [closedBracket.range(effect.value, effect.value + 1)] });\n' +
      '            else if (effect.is(tripleRestEffect))\n' +
      '                value = value.update({ add: [tripleRest.range(effect.value, effect.value + 1)] });',
  },
  // —— 多光标越过「全部或全不」(VSCode AutoClosingOvertypeOperation.isAutoClosingOvertype 逐个选区要求光标后正是自动补上的那个):
  // 上游右括号只看主光标(次光标会越过文件里原有的 `)`,少输入一个字符),引号按光标逐个决定(一处越过、一处又补一对)。
  // 不是全部能越过 → 交给普通输入 / 闭合判断(之后 VSCode 也要全部能闭合才闭合,quoteContextInput 与 handleOpen 已是全部或全不)
  {
    name: 'overtypeCloseAllCursors',
    anchor: /if \(bracket == closed && closedBracketAt\(state, state\.selection\.main\.from\)\)/,
    replacement: 'if (bracket == closed && state.selection.ranges.every(r => r.empty && closedBracketAt(state, r.from)))',
  },
  {
    name: 'overtypeSameAllCursors',
    anchor: /let stringPrefixes = config\.stringPrefixes \|\| defaults\.stringPrefixes;/,
    replacement:
      'let stringPrefixes = config.stringPrefixes || defaults.stringPrefixes;\n' +
      '    let overtypeAt = r => r.empty && nextChar(state.doc, r.head) == token && (closedBracketAt(state, r.head) || tripleRestAt(state, r.head));\n' +
      '    if (state.selection.ranges.some(overtypeAt) && !state.selection.ranges.every(overtypeAt))\n' +
      '        return null;',
  },
  {
    name: 'closedBracketAt',
    anchor: /state\.field\(bracketState\)\.between\(0, state\.doc\.length, from => \{\s*if \(from == pos\)\s*found = true;\s*\}\);/,
    replacement:
      'state.field(bracketState).between(0, state.doc.length, (from, _to, value) => {\n' +
      '        if (from == pos && value == closedBracket)\n' +
      '            found = true;\n' +
      '    });',
  },
  {
    // handleSame:光标后正是同一个引号时上游先看语法树「这里能开新字符串」就再补一对,自动补上的右引号(closedBracketAt / 三引号余下的)
    // 也不越过(对象方法简写 `{ a("|") }` 里 lezer 把 `"` 认作新字符串开头)。VSCode 越过不看 token(_isAutoClosingOvertype)→ 先判越过
    name: 'overtypeBeforeNodeStart',
    anchor: /if \(next == token\) \{\s*if \(nodeStart\(state, pos\)\) \{/,
    replacement:
      'if (next == token) {\n' +
      // 光标后是文件里原有的同一引号(某个字符串的开头,不是自动补上的):该引号不在 autoCloseBefore 里时 VSCode 不闭合
      //(_isBeforeClosingBrace 也因它同时是开引号而不成立)、也不越过 → 普通输入,多光标全部按普通输入(全部或全不);
      // 在引号用的 autoCloseBefore(codemirror-auto-closing 给的 quoteBefore)里(JS / TS 的反引号)照旧补一对
      '            if (nodeStart(state, pos) && !closedBracketAt(state, pos) && !tripleRestAt(state, pos) &&\n' +
      '                !(config.quoteBefore || config.before || defaults.before).includes(token))\n' +
      '                return dont = { range };\n' +
      '            if (nodeStart(state, pos) && !closedBracketAt(state, pos) && !tripleRestAt(state, pos)) {',
  },
  {
    name: 'tripleOvertype',
    anchor:
      /else if \(closedBracketAt\(state, pos\)\) \{\s*let isTriple = allowTriple && state\.sliceDoc\(pos, pos \+ token\.length \* 3\) == token \+ token \+ token;\s*let content = isTriple \? token \+ token \+ token : token;\s*return \{ changes: \{ from: pos, to: pos \+ content\.length, insert: content \},\s*range: EditorSelection\.cursor\(pos \+ content\.length\) \};/,
    replacement:
      'else if (closedBracketAt(state, pos) || tripleRestAt(state, pos)) {\n' +
      '                let isTriple = allowTriple && closedBracketAt(state, pos) && state.sliceDoc(pos, pos + token.length * 3) == token + token + token;\n' +
      '                return { changes: { from: pos, to: pos + token.length, insert: token },\n' +
      '                    effects: isTriple ? [tripleRestEffect.of(pos + token.length), tripleRestEffect.of(pos + token.length * 2)] : [],\n' +
      '                    range: EditorSelection.cursor(pos + token.length) };',
  },
  {
    // handleSame:引号前是单词字符就不闭合(canStartStringAt)—— 反引号也被拦住,JS / TS 标签模板 html`…` / String.raw`…` 不补右边。
    // VSCode getAutoClosingPair 的「单词字符后不闭合」只针对 ' 和 "。字符串 / 注释 / 属性值里照旧(VSCode JS 反引号 notIn string、
    // comment:给注释里的单词补右反引号不该多出一个;Vue 的 :b="…"(ScriptAttributeValue)是表达式,不算)—— 沿父节点找(字符串里的转义序列是子节点 Escape),遇模板插值 ${…} 即是代码。
    name: 'backtickAfterWord',
    anchor: /if \(canStartStringAt\(state, pos, stringPrefixes\) > -1 && !probablyInString\(state, pos, token, stringPrefixes\)\)/,
    replacement:
      'if (((token == "`" && !(() => { for (let n = syntaxTree(state).resolveInner(pos, -1), i = 0; n && i < 4; n = n.parent, i++) { ' +
      'if (/interpolation/i.test(n.name)) return false; if (/string|comment|(?<!script)attributevalue/i.test(n.name)) return true; } return false; })()) ' +
      '|| canStartStringAt(state, pos, stringPrefixes) > -1) && !probablyInString(state, pos, token, stringPrefixes))',
  },
  {
    // completeFromList(JS / TS 关键字与片段、Python / Go / SQL 内置名等语言包的静态列表)按 /\w+$/ 认光标前的单词:单词里有非 ASCII
    // 字母或 JS 的 `$`(`foo$|`、`größ|`、`变量|`)时认不出,⌃Space 显式触发仍以空前缀整表列出,同分按字母序 `break` 排第一,
    // 回车得 `foo$break`。VSCode CompletionModel 按光标处整个单词过滤:单词按语言定 —— ASCII 按 state.charCategorizer(字母 / 数字 /
    // `_` 加语言数据 wordChars:JS / TS 有 `$`,Python / Go 没有),非 ASCII 除空白外都算(组合附加符、emoji、`·` 等;VSCode JS wordPattern
    // 与默认单词 DEFAULT_WORD_REGEXP 只排除 ASCII 标点与空白);同上游 matchBefore 最多往前看 250 个字符
    name: 'completeFromListWord',
    anchor: /let \[validFor, match\] = options\.every\(o => \/\^\\w\+\$\/\.test\(o\.label\)\) \? \[\/\\w\*\$\/, \/\\w\+\$\/\] : prefixMatch\(options\);\s*return \(context\) => \{\s*let token = context\.matchBefore\(match\);/,
    replacement:
      'let wordy = options.every(o => /^\\w+$/.test(o.label)), [validFor, match] = wordy ? [/\\w*$/, /\\w+$/] : prefixMatch(options);\n' +
      '    if (wordy) validFor = (text, from, _to, state) => { let cat = state.charCategorizer(from); for (let ch of text) if (!continuoWordChar(cat, ch)) return false; return true; };\n' +
      '    return (context) => {\n' +
      '        let token = wordy ? continuoWordBefore(context) : context.matchBefore(match);',
  },
  {
    name: 'completeFromListWordHelper',
    anchor: /function completeFromList\(list\) \{/,
    replacement:
      'function continuoWordChar(cat, ch) {\n' +
      '    return cat(ch) == 0 || (ch.codePointAt(0) > 0x7f && !/\\s/u.test(ch));\n' +
      '}\n' +
      'function continuoWordBefore(context) {\n' +
      '    let { state, pos } = context, line = state.doc.lineAt(pos), cat = state.charCategorizer(pos), i = pos - line.from, stop = Math.max(0, i - 250);\n' +
      '    while (i > stop) {\n' +
      '        let prev = i >= 2 && /[\\udc00-\\udfff]/.test(line.text[i - 1]) && /[\\ud800-\\udbff]/.test(line.text[i - 2]) ? i - 2 : i - 1;\n' +
      '        if (!continuoWordChar(cat, line.text.slice(prev, i))) break;\n' +
      '        i = prev;\n' +
      '    }\n' +
      '    let from = line.from + i;\n' +
      '    return from < pos ? { from, to: pos, text: state.sliceDoc(from, pos) } : null;\n' +
      '}\n' +
      'function completeFromList(list) {',
  },
];

export function patchCloseBracketsState(code: string): string {
  let out = code;
  for (const p of PATCHES) {
    const hits = out.match(new RegExp(p.anchor.source, 'g'))?.length ?? 0;
    if (hits !== 1) {
      throw new Error(`[codemirror-close-brackets] @codemirror/autocomplete 产物里 ${p.name} 锚点命中 ${hits} 次(应为 1),补丁需重新评估`);
    }
    out = out.replace(p.anchor, p.replacement);
  }
  return out;
}

// renderer 与 vitest 解析 `@codemirror/autocomplete` 都走 exports 的 import 入口(dist/index.js)。
const AUTOCOMPLETE_BUNDLE = /[\\/]@codemirror[\\/]autocomplete[\\/]dist[\\/]index\.js$/;

/** renderer 构建(rollup)与 vitest(codemirror-patched project,需把 @codemirror/autocomplete 设为 inline)用。 */
export function codemirrorCloseBracketsPlugin(): Plugin {
  return {
    name: 'continuo:codemirror-close-brackets',
    enforce: 'pre',
    transform(code, id) {
      if (!AUTOCOMPLETE_BUNDLE.test(id.split('?')[0]!)) return null;
      return { code: patchCloseBracketsState(code), map: null };
    },
  };
}

/** dev 预打包(optimizeDeps 走 esbuild,绕过 vite transform)用。 */
export function codemirrorCloseBracketsEsbuildPlugin() {
  return {
    name: 'continuo:codemirror-close-brackets',
    setup(build: { onLoad: (o: { filter: RegExp }, cb: (a: { path: string }) => Promise<{ contents: string; loader: 'js' }>) => void }) {
      build.onLoad({ filter: AUTOCOMPLETE_BUNDLE }, async ({ path }) => ({
        contents: patchCloseBracketsState(await readFile(path, 'utf-8')),
        loader: 'js',
      }));
    },
  };
}
