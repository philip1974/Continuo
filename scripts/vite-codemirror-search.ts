import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

// @codemirror/search(6.7.3,当前最新)的 MultilineRegExpCursor.next:「紧接上一个匹配的空匹配跳过」在第一次 next() 也生效 ——
// 此前根本没有上一个匹配,游标起点处的空匹配被跳过。跨行类正则(含 \s \W \D \n \r [^)在文档开头的空匹配因此漏掉:`^\s*` 全部替换
// 跳过第一行、`^\s*$` 计数少首行的空行、⌥Enter / 单步替换同错(VSCode / JS 全局替换都算它)。构建期修补产物:只在上一个接受的匹配
//(被 test 拒掉的不算)是非空匹配、且空匹配恰在其终点时跳过(Ported from @codemirror/search src/regexp.ts,MIT,© Marijn Haverbeke)。
// 见 src/__tests__/editor-find-widget/README.md「跨行正则在起点的空匹配」。
// 升级 @codemirror/search 后锚点对不上直接报错:先看上游是否已修(修了就删本插件),没修再按新产物调整锚点。

const PATCHES: readonly { readonly name: string; readonly anchor: RegExp; readonly replacement: string }[] = [
  {
    // 跨行游标的判定同 VSCode isMultilineRegexSource(src/panels/Editor/regex-multiline.ts,两处须一致):上游另把 `\s` `\D` `[^`
    // 也算跨行,`\s+` 全部替换成空格把行合并掉(VSCode 逐行匹配,`\s` 匹配不到换行)
    name: 'multilineSource',
    anchor: /if \(\/\\\\\[sWDnr\]\|\\n\|\\r\|\\\[\\\^\/\.test\(query\)\)/,
    replacement:
      'if (((s) => { for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c === 10) return true; if (c === 92) { i++; if (i >= s.length) break; const n = s[i]; if (n === "n" || n === "r" || n === "W") return true; } } return false; })(query))',
  },
  {
    name: 'skipEmptyAfterMatch',
    anchor: /if \(match && !match\[0\] && match\.index == off\) \{/,
    replacement: 'if (match && !match[0] && match.index == off && this.afterNonEmpty) {',
  },
  {
    // 只记被接受的匹配:被 test 拒掉的(全字 / 选区内查找)不算「上一个匹配」—— 分块计数(MatchScan)只看得到接受的匹配,两者须一致;
    // VSCode Searcher 也只跳过与上一个匹配起点、长度都相同的空匹配
    name: 'recordNonEmpty',
    anchor:
      /(if \(this\.flat\.to >= this\.to \|\| match\.index \+ match\[0\]\.length <= this\.flat\.text\.length - 10\) \{\s*this\.matchPos = toCharEnd\(this\.text, to \+ \(from == to \? 1 : 0\)\);)\s*if \(this\.test && !this\.test\(from, to, match\)\)\s*continue;/,
    replacement:
      '$1\n                    if (this.test && !this.test(from, to, match)) {\n                        this.afterNonEmpty = false;\n                        continue;\n                    }\n                    this.afterNonEmpty = from != to;',
  },
  {
    // 正则全字匹配的词边界改用查询自带的分类(RegexpSearchQuery.wordCategorizer = VSCode wordSeparators,同非正则):上游按光标处语言的
    // charCategorizer,JS 的 `$`、CSS 的 `-` 算词字符,切到正则后全字计数变了(见 src/__tests__/editor-find-widget/README.md)
    name: 'wordCategorizer',
    anchor: /test = regexpWordTest\(state\.charCategorizer\(state\.selection\.main\.head\)\);/,
    replacement: 'test = regexpWordTest(spec.wordCategorizer || state.charCategorizer(state.selection.main.head));',
  },
  {
    // 全字 + 空匹配:同 VSCode isValidMatch(left / rightIsWordBounday 对空匹配只看前后字符),两侧都不是单词字符才算;上游空匹配
    // 一律放过(`\b` 全字全部替换把 `ab cd` 写成 `#ab# #cd#`)。codemirror-find isWholeWordIn 同口径
    name: 'emptyWholeWord',
    anchor: /return \(_from, _to, match\) => !match\[0\]\.length \|\|/,
    replacement:
      'return (_from, _to, match) => !match[0].length ? categorizer(charBefore(match.input, match.index)) != CharCategory.Word && categorizer(charAfter(match.input, match.index)) != CharCategory.Word :',
  },
];

export function patchMultilineRegExpCursor(code: string): string {
  let out = code;
  for (const p of PATCHES) {
    const hits = out.match(new RegExp(p.anchor.source, 'g'))?.length ?? 0;
    if (hits !== 1) {
      throw new Error(`[codemirror-search] @codemirror/search 产物里 ${p.name} 锚点命中 ${hits} 次(应为 1),补丁需重新评估`);
    }
    out = out.replace(p.anchor, p.replacement);
  }
  return out;
}

// renderer 与 vitest 解析 `@codemirror/search` 都走 exports 的 import 入口(dist/index.js)。
const SEARCH_BUNDLE = /[\\/]@codemirror[\\/]search[\\/]dist[\\/]index\.js$/;

/** renderer 构建(rollup)与 vitest(codemirror-patched project,@codemirror/* 整组 inline)用。 */
export function codemirrorSearchPlugin(): Plugin {
  return {
    name: 'continuo:codemirror-search',
    enforce: 'pre',
    transform(code, id) {
      if (!SEARCH_BUNDLE.test(id.split('?')[0]!)) return null;
      return { code: patchMultilineRegExpCursor(code), map: null };
    },
  };
}

/** dev 预打包(optimizeDeps 走 esbuild,绕过 vite transform)用。 */
export function codemirrorSearchEsbuildPlugin() {
  return {
    name: 'continuo:codemirror-search',
    setup(build: { onLoad: (o: { filter: RegExp }, cb: (a: { path: string }) => Promise<{ contents: string; loader: 'js' }>) => void }) {
      build.onLoad({ filter: SEARCH_BUNDLE }, async ({ path }) => ({
        contents: patchMultilineRegExpCursor(await readFile(path, 'utf-8')),
        loader: 'js',
      }));
    },
  };
}
