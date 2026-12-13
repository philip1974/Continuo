// BDD: editor-merge-conflict / 语法高亮:冲突标记行解析前遮成空白 —— JS / TS / JSX / TSX / YAML / Rust 等在第一个 `>>>>>>>`
// 之后照常高亮;位置不变、增量解析照常复用(编辑冲突上方不重解析到文末);任意分块的输入与整串遮罩结果一致;Markdown 不遮
import { describe, expect, it } from 'vitest';
import { EditorState, type Extension } from '@codemirror/state';
import { ensureSyntaxTree, language, syntaxTree, type LanguageSupport } from '@codemirror/language';
import { highlightTree, classHighlighter } from '@lezer/highlight';
import { languages } from '@codemirror/language-data';
import { javascript, tsxLanguage } from '@codemirror/lang-javascript';
import { pickLanguage, loadedLanguage } from '../../panels/Editor/CodeEditor';
import { unmaskedLanguage, withConflictMarkerMask } from '../../panels/Editor/codemirror-conflict-mask';
import { isMergeConflictMarkerLine } from '../../lib/merge-conflict-markers';

const TS_TAIL = [
  'export function f(a: number): string {',
  '  return `${a}` + "x"; // note',
  '}',
  'const re = /ab+/g;',
  'class C { m(): void {} }',
];
const CONFLICT = ['<<<<<<< HEAD', 'const a = 1;', '=======', 'const a = 2;', '>>>>>>> feature/x'];

function stateFor(file: string, doc: string, extra: Extension = []): EditorState {
  return EditorState.create({ doc, extensions: [pickLanguage(file), extra] });
}

/** from 之后的高亮(位置相对 from,便于和别的文档比较)。 */
function highlightsAfter(state: EditorState, from: number): string {
  const tree = ensureSyntaxTree(state, state.doc.length, 5000)!;
  const out: string[] = [];
  highlightTree(tree, classHighlighter, (f, t, cls) => {
    if (f >= from) out.push(`${f - from}-${t - from}:${cls}`);
  });
  return out.join(' ');
}

function errorCount(state: EditorState): number {
  let n = 0;
  ensureSyntaxTree(state, state.doc.length, 5000)!.iterate({
    enter: (node) => {
      if (node.type.isError) n += 1;
    },
  });
  return n;
}

describe('标记行之后照常高亮', () => {
  it.each(['a.ts', 'a.tsx', 'a.js', 'a.jsx', 'a.mjs'])('%s:`>>>>>>>` 之后与无冲突文件的高亮一致,无语法错误节点', (file) => {
    const head = `${CONFLICT.join('\n')}\n`;
    const tail = TS_TAIL.join('\n');
    const conflicted = stateFor(file, head + tail);
    // 对照:同样内容去掉标记行(只比较尾部相对位置的高亮)
    const cleanHead = `${CONFLICT.filter((l) => !isMergeConflictMarkerLine(l)).join('\n')}\n`;
    const clean = stateFor(file, cleanHead + tail);
    expect(highlightsAfter(conflicted, head.length)).toBe(highlightsAfter(clean, cleanHead.length));
    expect(highlightsAfter(conflicted, head.length)).toContain('tok-keyword');
    expect(errorCount(conflicted)).toBe(0);
  });

  it('YAML / Rust(按需加载的语言表语言同样遮罩)', async () => {
    const cases: [string, string, string[]][] = [
      ['a.yaml', 'YAML', ['a: 1', 'b: "s"  # c', 'c:', '  - x']],
      ['a.rs', 'Rust', ['fn f(a: i32) -> String {', '    format!("{}", a) // c', '}']],
    ];
    for (const [file, name, tail] of cases) {
      const support = (await languages.find((l) => l.name === name)!.load()) as LanguageSupport;
      const head = '<<<<<<< HEAD\n=======\n>>>>>>> feature/x\n';
      const mk = (doc: string) => EditorState.create({ doc, extensions: loadedLanguage(file, support) });
      const conflicted = mk(head + tail.join('\n'));
      const clean = mk(`${' '.repeat(12)}\n${' '.repeat(7)}\n${' '.repeat(17)}\n${tail.join('\n')}`);
      expect(highlightsAfter(conflicted, head.length)).toBe(highlightsAfter(clean, head.length));
    }
  });

  // 冲突示例写在字符串 / 注释里(测试夹具、文档):标记行上的结束符(反引号、引号、`*/`、`-->`)不能被遮掉,否则后续全文变成
  // 字符串 / 注释。语法树与不包遮罩的原语言完全一致
  it.each([
    ['TS 模板字符串', 'a.ts', 'const fixture = `a\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> feature`;\nexport function after(n: number) { return n; }\n'],
    ['JS 块注释', 'a.js', '/* example\n<<<<<<< HEAD\n=======\n>>>>>>> end */\nconst q = 1;\n'],
  ])('%s 里的冲突示例:之后照常高亮,语法树与不遮罩一致', (_name, file, doc) => {
    const state = stateFor(file, doc);
    const plain = unmaskedLanguage(state.facet(language))!.parser.parse(doc).toString();
    expect(ensureSyntaxTree(state, doc.length, 5000)!.toString()).toBe(plain);
    expect(highlightsAfter(state, doc.lastIndexOf('\n', doc.length - 2) + 1)).toContain('tok-keyword');
  });

  it.each([
    ['Python 三引号', 'a.py', 'Python', 'FIX = """\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> br"""\ndef after(x):\n    return 1\n'],
    ['HTML 注释', 'a.html', 'HTML', '<!--\n<<<<<<< HEAD\n=======\n>>>>>>> b -->\n<div class="a">x</div>\n'],
  ])('%s 里的冲突示例(语言表语言):语法树与不遮罩一致', async (_name, file, name, doc) => {
    const support = (await languages.find((l) => l.name === name)!.load()) as LanguageSupport;
    const state = EditorState.create({ doc, extensions: loadedLanguage(file, support) });
    expect(state.facet(language)).not.toBe(support.language); // 确实包了遮罩
    expect(ensureSyntaxTree(state, doc.length, 5000)!.toString()).toBe(support.language.parser.parse(doc).toString());
  });

  // 第八十四轮审计 A 组:变基 / 拣选的冲突标签 `>>>>>>> <sha> (提交说明)` 带撇号 / 反引号 / `/*` 时此前只遮 7 个标记字符,
  // 剩下的标签让 Python / SQL / PHP / TS 之后整段变成字符串 / 注释。真冲突整行遮:之后的高亮与删掉标记行一致
  it.each([
    ['a.py', 'Python', 'x = 1', ['def after(x):', '    return "s"  # c']],
    ['a.sql', 'SQL', 'SELECT 1;', ["SELECT a FROM t WHERE b = 'x';"]],
    ['a.php', 'PHP', '$a = 2;', ['$a = 1; // c', 'function f($x) { return $x; }']],
    ['a.ts', null, 'const a = 2;', ['export function f(a: number): string {', '  return `${a}`; // c', '}']],
  ] as const)('%s:变基冲突标签带撇号 / 反引号 / `/*` → 整行遮,之后与删掉标记行一致', async (file, name, ours, tailLines) => {
    const support = name === null ? javascript({ typescript: true }) : ((await languages.find((l) => l.name === name)!.load()) as LanguageSupport);
    const prelude = file.endsWith('.php') ? '<?php\n' : '';
    const label = "3f2a1b9 (Don't drop `index` /* yet)";
    const conflict = ['<<<<<<< HEAD', ours, `||||||| parent of ${label}`, ours, '=======', ours, `>>>>>>> ${label}`];
    const tail = `${tailLines.join('\n')}\n`;
    const mk = (lines: readonly string[]) => EditorState.create({ doc: `${prelude}${lines.join('\n')}\n${tail}`, extensions: loadedLanguage(file, support) });
    const conflicted = mk(conflict);
    const clean = mk(conflict.filter((l) => !isMergeConflictMarkerLine(l)));
    const after = highlightsAfter(conflicted, conflicted.doc.length - tail.length);
    expect(after).toBe(highlightsAfter(clean, clean.doc.length - tail.length));
    expect(after).toMatch(/tok-(keyword|variableName|definition)/);
  });

  it('文档本身不变:位置与文本原样(只有解析器看到空白)', () => {
    const doc = `${CONFLICT.join('\n')}\n${TS_TAIL.join('\n')}`;
    const state = stateFor('a.ts', doc);
    expect(state.doc.toString()).toBe(doc);
    expect(syntaxTree(state).length).toBe(doc.length);
  });

  it('Markdown 源码模式不遮(`=======` 是 Setext 标题下划线)', () => {
    const state = EditorState.create({ doc: 'Title\n=======\n', extensions: pickLanguage('a.md') });
    let setext = false;
    ensureSyntaxTree(state, state.doc.length, 5000)!.iterate({
      enter: (n) => {
        if (n.name === 'SetextHeading1') setext = true;
      },
    });
    expect(setext).toBe(true);
  });

  it('语言名与语言身份:名称照旧,unmaskedLanguage 取回原语言(JSX 自动闭合按 tsxLanguage 判断)', () => {
    const state = stateFor('a.tsx', 'const a = <div></div>;');
    const lang = state.facet(language);
    expect(lang?.name).toBe(tsxLanguage.name);
    expect(unmaskedLanguage(lang)).toBe(tsxLanguage);
    // 同一语言只包一次(compartment 重配同一语言不算换语言)
    expect(stateFor('b.tsx', '').facet(language)).toBe(lang);
  });
});

describe('遮罩规则', () => {
  const ts = withConflictMarkerMask(javascript({ typescript: true })).language.parser;
  const plain = javascript({ typescript: true }).language.parser;

  it('只认标记行(行首 <<<<<<< / ||||||| / >>>>>>>、整行 =======,CRLF 的 \\r 不算行内容),标记行整行当空白;其它行原样解析', () => {
    const notMarkers = 'let x = 1 <<<<<<< 2;\n ;\n======== ;\n';
    expect(ts.parse(notMarkers).toString()).toBe(plain.parse(notMarkers).toString());
    const markers = '<<<<<<< HEAD\r\nconst a = 1;\r\n||||||| base\r\n=======\r\nconst a = 2;\r\n>>>>>>> b`\r\nlet z = 3;\r\n';
    const blanked = markers.replace(/^(<<<<<<<|\|\|\|\|\|\|\||=======|>>>>>>>)[^\r\n]*/gm, (l) => ' '.repeat(l.length));
    expect(ts.parse(markers).toString()).toBe(plain.parse(blanked).toString());
  });

  it('任意分块的输入(行内断块、不按行分块)与整串解析的语法树一致(真冲突与模板字符串里的示例混在一起)', () => {
    const doc = [
      ...CONFLICT,
      ...TS_TAIL,
      '<<<<<<< a',
      '=======',
      ">>>>>>> 1a2b3c4 (it's `x` /* y)",
      'let z = 1 >> 2;',
      'const t = `',
      '<<<<<<< a label longer than several chunks',
      '=======',
      '>>>>>>> another long label spanning chunks`;',
      ...TS_TAIL,
    ].join('\n');
    const expected = ts.parse(doc).toString();
    expect(expected).toContain('TemplateString');
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let k = 0; k < 30; k++) {
      const input = {
        length: doc.length,
        lineChunks: false,
        chunk: (from: number) => doc.slice(from, from + 1 + Math.floor(rand() * 9)),
        read: (from: number, to: number) => doc.slice(from, to),
      };
      expect(ts.parse(input).toString()).toBe(expected);
    }
  });
});

describe('增量解析', () => {
  // 冲突在文件开头、其后大量代码:在冲突上方 / 下方输入只重解析改动附近(未遮罩时 `>>>>>>>` 之后全文是错误恢复出的结构,
  // 每次输入都重解析到文末)
  it('冲突之后的大文件里逐键输入,每次读取的字符与无冲突的同样文件相当(远少于全文)', () => {
    const typedReads = (head: readonly string[]) => {
      const lines = [...head, ...Array.from({ length: 20_000 }, (_, i) => `export const v${i} = ${i};`)];
      const doc = lines.join('\n');
      let state = stateFor('a.ts', doc);
      ensureSyntaxTree(state, state.doc.length, 60_000);
      let pos = lines.slice(0, 60).join('\n').length;
      const parser = state.facet(language)!.parser;
      let read = 0;
      const orig = parser.createParse.bind(parser);
      // 统计内层输入被读的字符数(遮罩层之上;CodeMirror 经 startParse 进入)
      (parser as { createParse: typeof parser.createParse }).createParse = (input, fragments, ranges) =>
        orig(
          {
            length: input.length,
            lineChunks: input.lineChunks,
            chunk: (from) => {
              const c = input.chunk(from);
              read += c.length;
              return c;
            },
            read: (from, to) => {
              read += to - from;
              return input.read(from, to);
            },
          },
          fragments,
          ranges,
        );
      try {
        for (let k = 0; k < 5; k++) {
          state = state.update({ changes: { from: pos, insert: 'x' } }).state;
          pos += 1;
          ensureSyntaxTree(state, state.doc.length, 60_000);
        }
      } finally {
        delete (parser as { createParse?: unknown }).createParse;
      }
      expect(errorCount(state)).toBe(0);
      return { read, length: doc.length };
    };
    const conflicted = typedReads(CONFLICT);
    const clean = typedReads(['//', '//', '//', '//', '//']);
    expect(conflicted.read).toBeGreaterThan(0);
    expect(conflicted.read).toBeLessThan(clean.read * 1.5);
    expect(conflicted.read).toBeLessThan(conflicted.length / 5);
  });

  it('输入出 / 删掉标记行后,增量结果与重新整篇解析一致', () => {
    const doc = [...TS_TAIL, ...TS_TAIL].join('\n');
    let state = stateFor('a.ts', doc);
    ensureSyntaxTree(state, state.doc.length, 5000);
    const edits: [number, number, string][] = [
      [0, 0, '>>>>>>> x\n'],
      [0, 0, '<<<<<<< HEAD\n'],
      [TS_TAIL[0]!.length + 23, TS_TAIL[0]!.length + 23, '\n=======\n'],
      [0, 1, ''],
      [5, 5, 'y'],
    ];
    for (const [from, to, insert] of edits) {
      state = state.update({ changes: { from: Math.min(from, state.doc.length), to: Math.min(to, state.doc.length), insert } }).state;
      const inc = ensureSyntaxTree(state, state.doc.length, 5000)!.toString();
      const fresh = ensureSyntaxTree(stateFor('a.ts', state.doc.toString()), state.doc.length, 5000)!.toString();
      expect(inc).toBe(fresh);
    }
  });
});
