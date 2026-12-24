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
      'if (token == before && nextChar(state.doc, range.head) == closing(codePointAt(token, 0)) && closedBracketAt(state, range.head) && ' +
      // 引号(左右同字符):光标两侧连着的同一引号个数相同才成对删 —— 三引号收尾越过一部分(三个引号 + a + 一个引号 | 两个引号)时退格只删刚越过的那个
      '(closing(codePointAt(token, 0)) != token || (() => { let n = token.length, h = range.head, b = 0, a = 0; ' +
      'while (h - (b + 1) * n >= 0 && state.sliceDoc(h - (b + 1) * n, h - b * n) == token) b++; ' +
      'while (state.sliceDoc(h + a * n, h + (a + 1) * n) == token) a++; return a == b; })()))',
  },
  {
    // handleSame:键入引号越过自动补上的三引号时一次越过整组 → 手敲收尾的三个引号成了 5 个(第一个越过三个,后两个各插一个)。
    // VSCode autoClosingOvertype 每次只越过一个 → 只越过一个;越过的是整组三引号的第一个时,把后两个也记为「自动补上的」(可继续越过)。
    // 只在整组还在(isTriple)时记:不看「后面还是同一个引号」—— 那可能是用户原有的引号(x = 两个引号|"abc")。
    name: 'tripleOvertype',
    anchor:
      /let content = isTriple \? token \+ token \+ token : token;\s*return \{ changes: \{ from: pos, to: pos \+ content\.length, insert: content \},\s*range: EditorSelection\.cursor\(pos \+ content\.length\) \};/,
    replacement:
      'return { changes: { from: pos, to: pos + token.length, insert: token },\n' +
      '                    effects: isTriple ? [closeBracketEffect.of(pos + token.length), closeBracketEffect.of(pos + token.length * 2)] : [],\n' +
      '                    range: EditorSelection.cursor(pos + token.length) };',
  },
  {
    // handleSame:引号前是单词字符就不闭合(canStartStringAt)—— 反引号也被拦住,JS / TS 标签模板 html`…` / String.raw`…` 不补右边。
    // VSCode getAutoClosingPair 的「单词字符后不闭合」只针对 ' 和 "。
    name: 'backtickAfterWord',
    anchor: /if \(canStartStringAt\(state, pos, stringPrefixes\) > -1 && !probablyInString\(state, pos, token, stringPrefixes\)\)/,
    replacement:
      // 字符串 / 注释里照旧(VSCode JS 反引号 notIn string、comment):给注释里的单词补右反引号不该多出一个
      'if (((token == "`" && !/string|comment/i.test(syntaxTree(state).resolveInner(pos, -1).name)) || canStartStringAt(state, pos, stringPrefixes) > -1) && !probablyInString(state, pos, token, stringPrefixes))',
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
