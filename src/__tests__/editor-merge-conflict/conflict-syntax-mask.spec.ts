// BDD: editor-merge-conflict / 语法高亮:冲突标记行解析前遮成空白 —— JS / TS / JSX / TSX / YAML / Rust 等在第一个 `>>>>>>>`
// 之后照常高亮;位置不变、增量解析照常复用(编辑冲突上方不重解析到文末);任意分块的输入与整串遮罩结果一致;Markdown 不遮
import { describe, expect, it } from 'vitest';
import { EditorState, type Extension } from '@codemirror/state';
import { ensureSyntaxTree, language, syntaxTree, type LanguageSupport } from '@codemirror/language';
import { highlightTree, classHighlighter } from '@lezer/highlight';
import { languages } from '@codemirror/language-data';
import { javascript, tsxLanguage } from '@codemirror/lang-javascript';
import { pickLanguage, loadedLanguage } from '../../panels/Editor/CodeEditor';
import {
  maskConflictMarkerLines,
  unmaskedLanguage,
  withConflictMarkerMask,
} from '../../panels/Editor/codemirror-conflict-mask';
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
  it('只遮标记行(行首 <<<<<<< / ||||||| / >>>>>>>、整行 =======),长度不变;CRLF 的 \\r 不算行内容', () => {
    const src = ['<<<<<<< HEAD', 'x <<<<<<< y', '||||||| base', '=======', '======== ', '>>>>>>> b', ' >>>>>>> c', '=======\r', ''].join('\n');
    const out = maskConflictMarkerLines(src);
    expect(out.length).toBe(src.length);
    expect(out.split('\n')).toEqual([
      ' '.repeat(12),
      'x <<<<<<< y',
      ' '.repeat(12),
      ' '.repeat(7),
      '======== ',
      ' '.repeat(9),
      ' >>>>>>> c',
      ' '.repeat(8),
      '',
    ]);
  });

  it('任意分块的输入(行内断块、不按行分块)与整串遮罩的解析树一致', () => {
    const doc = [...CONFLICT, ...TS_TAIL, '<<<<<<< a', '=======', '>>>>>>> b', 'let z = 1 >> 2;'].join('\n');
    const wrapped = withConflictMarkerMask(javascript({ typescript: true })).language.parser;
    const expected = wrapped.parse(maskConflictMarkerLines(doc)).toString();
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let k = 0; k < 30; k++) {
      const input = {
        length: doc.length,
        lineChunks: false,
        chunk: (from: number) => doc.slice(from, from + 1 + Math.floor(rand() * 9)),
        read: (from: number, to: number) => doc.slice(from, to),
      };
      expect(wrapped.parse(input).toString()).toBe(expected);
    }
  });
});

describe('增量解析', () => {
  // 冲突在文件开头、其后大量代码:在冲突上方 / 下方输入只重解析改动附近(未遮罩时 `>>>>>>>` 之后全文是错误恢复出的结构,
  // 每次输入都重解析到文末)
  it('冲突之后的大文件里逐键输入,每次读取的字符远少于全文', () => {
    const lines = [...CONFLICT, ...Array.from({ length: 20_000 }, (_, i) => `export const v${i} = ${i};`)];
    const doc = lines.join('\n');
    let state = stateFor('a.ts', doc);
    ensureSyntaxTree(state, state.doc.length, 60_000);
    let pos = lines.slice(0, 60).join('\n').length;
    const lang = state.facet(language)!;
    const parser = lang.parser;
    let read = 0;
    const orig = parser.createParse.bind(parser);
    // 统计内层输入被读的字符数(遮罩层之上)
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
    expect(read).toBeLessThan(doc.length / 10);
    expect(errorCount(state)).toBe(0);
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
