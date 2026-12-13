// BDD: editor-merge-conflict / 语法高亮遮罩的验收语义(fuzz):随机语言 × 随机标签字符 × 两种场景(可混在同一文件里)
// (a) 真冲突(合并:分支名;变基 / 拣选:`<sha> (任意标题)`;diff3 `||||||| …`;标签字符任意)→ 语法树与「整行删掉标记行」一致;
// (b) 字符串 / 注释里的冲突示例(模板字符串、三引号、块注释、HTML 注释 …,最后一个标记行带结束符)→ 语法树与不遮罩一致。
// 期望 = 原语言(不包遮罩)解析「删掉真冲突标记行、保留示例」的文本,节点位置映射回原文后逐个相同;增量解析(随机编辑后)同样成立。
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree, type LanguageSupport } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { javascript } from '@codemirror/lang-javascript';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { withConflictMarkerMask } from '../../panels/Editor/codemirror-conflict-mask';

type Tree = ReturnType<LanguageSupport['language']['parser']['parse']>;

interface Lang {
  readonly name: string;
  readonly load: () => Promise<LanguageSupport>;
  /** 文件开头(PHP 的 `<?php`)。 */
  readonly prelude?: string;
  /** 合法的一行代码(冲突两侧、前后文)。 */
  readonly code: readonly string[];
  /** 可跨行的字符串 / 注释:开头(含之前的代码)、结尾(紧跟在最后一个标记行后)、示例标签里不能出现的字符。 */
  readonly wrappers: readonly { open: string; close: string; avoid: string }[];
}

const fromTable = (name: string) => async () => (await languages.find((l) => l.name === name)!.load()) as LanguageSupport;

const LANGS: readonly Lang[] = [
  {
    name: 'TS',
    load: async () => javascript({ typescript: true }),
    code: ['const a: number = 1;', 'export function f(x: string) { return x + "y"; }', 'let s = `t${1}`; // c', 'class C { m(): void {} }'],
    wrappers: [
      { open: 'const fx = `', close: '`;', avoid: '`$\\' },
      { open: '/* example', close: ' */', avoid: '*' },
    ],
  },
  {
    name: 'JS',
    load: async () => javascript(),
    code: ['var a = 1;', 'function f(x) { return x * 2; }', 'const re = /ab+/g;'],
    wrappers: [
      { open: 'const fx = `', close: '`;', avoid: '`$\\' },
      { open: '/**', close: ' */', avoid: '*' },
    ],
  },
  {
    name: 'TSX',
    load: async () => javascript({ typescript: true, jsx: true }),
    code: ['const el = <div className="a">x</div>;', 'export const n: number = 2;', 'function g() { return <><b /></>; }'],
    wrappers: [
      { open: 'const fx = `', close: '`;', avoid: '`$\\' },
      { open: '/*', close: '*/', avoid: '*' },
    ],
  },
  {
    name: 'Python',
    load: fromTable('Python'),
    code: ['x = 1', 'def f(a):', '    return a + 1', 'print("s", \'t\')  # c', 'class K:', '    pass'],
    wrappers: [
      { open: 'FIX = """', close: '"""', avoid: '"\\' },
      { open: "DOC = '''", close: "'''", avoid: "'\\" },
    ],
  },
  {
    name: 'SQL',
    load: fromTable('SQL'),
    code: ["SELECT a, b FROM t WHERE c = 'x';", 'INSERT INTO t (a) VALUES (1);', '-- note', 'UPDATE t SET a = 2;'],
    wrappers: [
      { open: '/* example', close: ' */', avoid: '*' },
      { open: "SELECT '", close: "';", avoid: "'\\" },
    ],
  },
  {
    name: 'PHP',
    load: fromTable('PHP'),
    prelude: '<?php\n',
    code: ['$a = 1;', 'function f($x) { return $x . "y"; }', "echo 'hi'; // c", 'class C { public $p = 2; }'],
    wrappers: [
      { open: '/* example', close: ' */', avoid: '*' },
      { open: "$s = '", close: "';", avoid: "'\\" },
    ],
  },
  {
    name: 'YAML',
    load: fromTable('YAML'),
    code: ['a: 1', 'b: "s"  # c', 'c:', '  - x', 'd: [1, 2]'],
    wrappers: [
      { open: 'q: "', close: '"', avoid: '"\\#' },
      { open: "r: '", close: "'", avoid: "'#" },
    ],
  },
  {
    name: 'Rust',
    load: fromTable('Rust'),
    code: ['fn f(a: i32) -> String { format!("{}", a) }', 'const N: u8 = 3; // c', 'struct S { x: i32 }'],
    wrappers: [
      { open: '/* example', close: ' */', avoid: '*/' },
      { open: 'const S: &str = "', close: '";', avoid: '"\\' },
    ],
  },
  {
    name: 'CSS',
    load: async () => css(),
    code: ['.a { color: red; }', '#b > p { margin: 0 auto; }', '@media (min-width: 1px) { .c { top: 0; } }'],
    wrappers: [{ open: '/* example', close: ' */', avoid: '*' }],
  },
  {
    name: 'HTML',
    load: async () => html(),
    code: ['<div class="a">x</div>', '<p>t <b>u</b></p>', '<script>let s = `v`;</script>', '<!-- c -->'],
    wrappers: [
      { open: '<!--', close: ' -->', avoid: '->!' },
      { open: '<script>const fx = `', close: '`;</script>', avoid: '`$\\<' },
    ],
  },
];

const pick = <T,>(xs: readonly T[], r: () => number = Math.random): T => xs[Math.floor(r() * xs.length)]!;

const LABEL_CHARS = [..."abcXYZ019 ._/-+@~^:,()#!&'\"`*{}[]$\\<>;=|%?\t", '*/', '/*', '-->', '"""', "'''", '${', 'é', '분', '中'];

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface Doc {
  readonly text: string;
  /** 期望里删掉的行(真冲突的标记行):[行首, 含换行的行尾)。 */
  readonly removed: readonly (readonly [number, number])[];
}

function generate(lang: Lang, rand: () => number): Doc {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const label = (avoid = '') => {
    let s = '';
    const n = Math.floor(rand() * 12);
    for (let i = 0; i < n; i++) {
      const c = pick(LABEL_CHARS);
      if (![...c].some((ch) => avoid.includes(ch))) s += c;
    }
    return s;
  };
  const sha = () => Array.from({ length: 7 + Math.floor(rand() * 33) }, () => '0123456789abcdef'[Math.floor(rand() * 16)]).join('');
  const realLabel = () => {
    const r = rand();
    if (r < 0.3) return ` feature/${label('\t')}`;
    if (r < 0.7) return ` ${sha()} (${label()})`;
    return ` ${label()}`;
  };
  const lines: { text: string; removed: boolean }[] = [];
  const push = (text: string, removed = false) => lines.push({ text, removed });
  const code = () => push(pick(lang.code));
  if (lang.prelude) push(lang.prelude.slice(0, -1));
  const blocks = 1 + Math.floor(rand() * 4);
  for (let b = 0; b < blocks; b++) {
    if (rand() < 0.7) code();
    if (rand() < 0.5) {
      // (a) 真冲突
      const diff3 = rand() < 0.3;
      push(`<<<<<<<${rand() < 0.5 ? ' HEAD' : realLabel()}`, true);
      code();
      if (diff3) {
        push(`|||||||${rand() < 0.5 ? ' merged common ancestors' : realLabel()}`, true);
        if (rand() < 0.5) code();
      }
      push('=======', true);
      code();
      push(`>>>>>>>${realLabel()}`, true);
    } else {
      // (b) 字符串 / 注释里的示例:最后一个标记行带结束符
      const w = pick(lang.wrappers);
      push(w.open);
      push(`<<<<<<< ${label(w.avoid)}`);
      push('inside');
      if (rand() < 0.3) push(`||||||| ${label(w.avoid)}`);
      push('=======');
      push('other');
      push(`>>>>>>> ${label(w.avoid)}${w.close}`);
    }
  }
  code();
  code();
  let text = '';
  const removed: [number, number][] = [];
  for (const l of lines) {
    const from = text.length;
    text += `${l.text}\n`;
    if (l.removed) removed.push([from, text.length]);
  }
  return { text, removed };
}

/** 节点序列(名称 + 位置);mapPos 把位置换到期望文本的坐标。 */
function nodes(tree: Tree, mapPos: (p: number) => number = (p) => p): string[] {
  const out: string[] = [];
  tree.iterate({
    enter: (n) => {
      const from = mapPos(n.from);
      const to = mapPos(n.to);
      // 整个落在删掉的标记行里的节点(HTML 把遮成的空白当 Text)不算
      if (from === to && n.from !== n.to) return;
      out.push(`${n.name}@${from}-${to}`);
    },
  });
  return out;
}

function expected(lang: LanguageSupport, doc: Doc): { tree: Tree; mapPos: (p: number) => number } {
  let text = '';
  let at = 0;
  for (const [from, to] of doc.removed) {
    text += doc.text.slice(at, from);
    at = to;
  }
  text += doc.text.slice(at);
  const mapPos = (p: number) => {
    let shift = 0;
    for (const [from, to] of doc.removed) {
      if (p >= to) shift += to - from;
      else if (p > from) return from - shift;
    }
    return p - shift;
  };
  return { tree: lang.language.parser.parse(text), mapPos };
}

const supports = new Map<string, LanguageSupport>();
async function supportOf(lang: Lang): Promise<LanguageSupport> {
  let s = supports.get(lang.name);
  if (s === undefined) {
    s = await lang.load();
    supports.set(lang.name, s);
  }
  return s;
}

describe('遮罩验收语义 fuzz', () => {
  it.each(LANGS.map((l) => [l.name, l] as const))('%s:真冲突整行删掉、字符串 / 注释里的示例不遮(整篇解析)', async (_n, lang) => {
    const support = await supportOf(lang);
    const parser = withConflictMarkerMask(support).language.parser;
    const rand = rng(lang.name.length * 7919 + 17);
    for (let k = 0; k < 120; k++) {
      const doc = generate(lang, rand);
      const want = expected(support, doc);
      const got = parser.parse(doc.text);
      const ctx = `#${k}\n${doc.text}`;
      expect(nodes(got, want.mapPos), ctx).toEqual(nodes(want.tree));
    }
  });

  it.each(LANGS.map((l) => [l.name, l] as const))('%s:编辑器里随机编辑(增量解析)后仍满足', async (_n, lang) => {
    const support = await supportOf(lang);
    const ext = withConflictMarkerMask(support);
    const rand = rng(lang.name.length * 104729 + 3);
    for (let k = 0; k < 40; k++) {
      const doc = generate(lang, rand);
      const want = nodes(expected(support, doc).tree);
      const check = (state: EditorState, step: string) =>
        expect(nodes(ensureSyntaxTree(state, state.doc.length, 5000)!, expected(support, doc).mapPos), `#${k} ${step}\n${doc.text}`).toEqual(want);
      // 先解析少一行的文档,再把这一行插回去(增量:插回的可能是标记行 / 结束符所在行)
      const starts = [0, ...[...doc.text.matchAll(/\n/g)].map((m) => m.index + 1)].filter((p) => p < doc.text.length);
      const from = starts[Math.floor(rand() * starts.length)]!;
      const to = doc.text.indexOf('\n', from) + 1;
      let state = EditorState.create({ doc: doc.text.slice(0, from) + doc.text.slice(to), extensions: ext });
      ensureSyntaxTree(state, state.doc.length, 5000);
      state = state.update({ changes: { from, insert: doc.text.slice(from, to) } }).state;
      check(state, `插回 ${from}`);
      // 随机位置敲一个字符再删掉
      const pos = Math.floor(rand() * doc.text.length);
      state = state.update({ changes: { from: pos, insert: pick(['`', '"', "'", '*', 'x', '\n'], rand) } }).state;
      ensureSyntaxTree(state, state.doc.length, 5000);
      state = state.update({ changes: { from: pos, to: pos + 1 } }).state;
      check(state, `敲删 ${pos}`);
    }
  });
});
