// @vitest-environment jsdom
// BDD: editor-bracket-matching —— 光标贴着括号时高亮它与配对括号:单个括号配对与 CodeMirror matchBrackets 相同,光标处取哪对按
// VSCode matchBracket(非代码区间不算、两侧都贴着取右边),大文件远端括号不卡。见同目录 README。
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { StreamLanguage, forceParsing, matchBrackets as cmMatchBrackets } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { html } from '@codemirror/lang-html';
import { json } from '@codemirror/lang-json';
import { css } from '@codemirror/lang-css';
import { markdown } from '@codemirror/lang-markdown';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { matchBrackets } from '@/panels/Editor/codemirror-bracket-matching';
import { isNonCodeAt, nonCodeRanges } from '@/panels/Editor/codemirror-non-code';
import { cpuMs } from '../_helpers/cpu-time';

/** 一次选区派发的 CPU 时间上限(VSCode 括号匹配给 20ms;CodeMirror 原版贴 2MB 扁平 JSON 末尾 `]` 约 0.6s)。 */
const DISPATCH_CPU_BUDGET_MS = 50;

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

function mount(doc: string, lang: Extension, pos = 0): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.cursor(pos), extensions: [codeEditorBasicSetup, lang] }),
    parent,
  });
  forceParsing(view, view.state.doc.length, 20_000);
  views.push(view);
  return view;
}

/** 编辑器里画出的匹配 / 不匹配括号标记:[from, to, 类名]。 */
function marks(view: EditorView): [number, number, string][] {
  const out: [number, number, string][] = [];
  for (const el of view.contentDOM.querySelectorAll('.cm-matchingBracket, .cm-nonmatchingBracket')) {
    const from = view.posAtDOM(el, 0);
    out.push([from, from + (el.textContent ?? '').length, el.className]);
  }
  return out;
}

// 旧式模式(StreamLanguage,语法树扁平):走按字符扫描的路径
const legacy = StreamLanguage.define<null>({
  startState: () => null,
  token(stream) {
    if (stream.match(/^"[^"]*"?/)) return 'string';
    stream.next();
    return null;
  },
});

const SAMPLES: [string, string, Extension][] = [
  ['JSON', '{"a": [1, {"b": [2, 3]}], "c": "x[y", "d": [1, 2}, "e": {}}\n[ ]]', json()],
  ['JS', 'function f(a, b) {\n  return [a, (b)] /* ( ] */ + "(" + `${a}[`;\n}\nconst r = /[(]/; if (x) { y(]; }\n', javascript()],
  ['JSX', 'const x = <div className="a">{y.map((z) => <b key={z}>{z}</b>)}</div>;\n<br />', javascript({ jsx: true })],
  ['HTML', '<div><p>hi</p><br><span>(x]</span><ul><li>a<li>b</ul></div>\n<p>open', html()],
  ['CSS', 'a[href] { color: rgb(1, 2, 3); }\n@media (x) { b { } ', css()],
  ['Markdown', '# t\n[a](b) `(x]` ![i](j)\n', markdown()],
  ['JSON 未闭合', '{"a": [1, [2, {"b": 3], 4\n', json()],
  ['JS 不完整', 'f(a, [b, {c: (d]}\nif (x { y(); } )) ]\nclass A { m() { return g(h(1)', javascript()],
  ['HTML 不完整', '<div><span>a</div></span><p><b>x</p>\n</i>', html()],
  ['旧式模式','f(a, "(", [b]) { c] } (', legacy],
  ['纯文本', 'a (b [c] {d}) e] (', []],
];

describe('与 CodeMirror bracketMatching 结果一致(正常大小文件)', () => {
  for (const [name, doc, lang] of SAMPLES) {
    it(`${name}:每个位置、两个方向的配对结果相同`, () => {
      const { state } = mount(doc, lang);
      for (let pos = 0; pos <= doc.length; pos++) {
        for (const dir of [-1, 1] as const) {
          expect(JSON.stringify(matchBrackets(state, pos, dir)), `${name} pos=${pos} dir=${dir}`).toBe(
            JSON.stringify(cmMatchBrackets(state, pos, dir)),
          );
        }
      }
    });
  }

  it('编辑器里的标记:JSON 光标在 `]` 后高亮 `[` 与 `]`;不配对用 cm-nonmatchingBracket', () => {
    const v = mount('{"a": [1, 2], "b": 3}', json(), 12);
    expect(marks(v)).toEqual([
      [6, 7, 'cm-matchingBracket'],
      [11, 12, 'cm-matchingBracket'],
    ]);
    const p = mount('x (a] y', [], 5);
    expect(marks(p)).toEqual([
      [2, 3, 'cm-nonmatchingBracket'],
      [4, 5, 'cm-nonmatchingBracket'],
    ]);
  });

  it('编辑后按新的语法树重新配对(光标在同一对括号附近移动时沿用的结果不会过期)', () => {
    const v = mount('[[1, 2], [3]]', json(), 13);
    const same = (): void => {
      for (let pos = 0; pos <= v.state.doc.length; pos++)
        for (const dir of [-1, 1] as const)
          expect(JSON.stringify(matchBrackets(v.state, pos, dir))).toBe(JSON.stringify(cmMatchBrackets(v.state, pos, dir)));
    };
    expect(matchBrackets(v.state, 13, -1)?.end).toEqual({ from: 0, to: 1 });
    for (const changes of [{ from: 0, to: 1 }, { from: 8, insert: '{' }, { from: 3, insert: ']' }]) {
      v.dispatch({ changes });
      forceParsing(v, v.state.doc.length, 5000);
      v.dispatch({ selection: EditorSelection.cursor(v.state.doc.length) });
      same();
    }
  });

  it('HTML 标签:光标在结束标签名上高亮开始与结束标签名', () => {
    const doc = '<div><p>hi</p></div>';
    const v = mount(doc, html(), doc.indexOf('</div>') + 3);
    expect(marks(v).map(([f, t]) => doc.slice(f, t))).toEqual(['div', 'div']);
  });
});

describe('与 VSCode matchBracket 一致的取舍(第 302 轮 B 组)', () => {
  /** 光标放在 doc 里 `|` 处,返回高亮的 [起, 止, 类名]。 */
  const at = (marked: string, lang: Extension): [number, number, string][] =>
    marks(mount(marked.replace('|', ''), lang, marked.indexOf('|')));
  const M = 'cm-matchingBracket';

  it('字符串 / 注释 / 正则 / 模板字符串正文里的括号不高亮', () => {
    for (const doc of [
      '// call f(|x) now',
      '// call f(x)| now',
      'const s = "a(|b)";',
      "const s = 'a(b)|';",
      '/* [| ] */',
      'const r = /a(|b)/;',
      'const t = `a(|b)`;',
      'const t = `${x}[|]`;',
    ])
      expect(at(doc, javascript()), doc).toEqual([]);
    expect(at('f("(|)")', legacy)).toEqual([]);
  });

  it('逐字符判断非代码(isNonCodeAt)与转到括号 / 括号着色用的 nonCodeRanges 口径相同', () => {
    for (const [name, doc, lang] of SAMPLES) {
      const { state } = mount(doc, lang);
      const ranges = nonCodeRanges(state, 0, doc.length);
      for (let pos = 0; pos < doc.length; pos++) {
        let inside = false;
        for (let i = 0; i < ranges.length; i += 2) if (ranges[i]! <= pos && pos < ranges[i + 1]!) inside = true;
        expect(isNonCodeAt(state, pos), `${name} pos=${pos}`).toBe(inside);
      }
    }
  });

  it('代码里的括号照常高亮(含模板插值;配对时不理会字符串里的括号)', () => {
    expect(at('f(|")", x)', javascript())).toEqual([
      [1, 2, M],
      [8, 9, M],
    ]);
    expect(at('const t = `a${f(|x)}`;', javascript())).toEqual([
      [15, 16, M],
      [17, 18, M],
    ]);
    expect(at('f(|"(", [b])', legacy)).toEqual([
      [1, 2, M],
      [10, 11, M],
    ]);
  });

  it('光标左右都贴着括号时取右边那个(VSCode 按括号起点取最大):`f(g(x)|)` 外层、`a(x)|(y)` 右边一对', () => {
    for (const lang of [javascript(), []]) {
      expect(at('f(g(x)|)', lang)).toEqual([
        [1, 2, M],
        [6, 7, M],
      ]);
      expect(at('a(x)|(y)', lang)).toEqual([
        [4, 5, M],
        [6, 7, M],
      ]);
      // 右边配不上时取左边配上的(VSCode 只取配上的括号对)
      expect(at('(x)|(', lang)).toEqual([
        [0, 1, M],
        [2, 3, M],
      ]);
    }
  });
});

describe('大文件远端括号不卡', () => {
  const big = `[${Array.from({ length: 520_000 }, (_, i) => String(i % 1000)).join(',')}]`; // 约 2MB 扁平数组

  it(`2MB 扁平 JSON 数组:光标贴末尾 \`]\` 一次选区派发 < ${DISPATCH_CPU_BUDGET_MS}ms,且仍高亮首尾括号`, () => {
    const v = mount(big, json());
    const at = (pos: number): void => v.dispatch({ selection: EditorSelection.cursor(pos) });
    // 光标从末尾数字移到 `]` 后(先在开头 `[` 处匹配一次,换掉沿用的结果,量的是重新配对);三次取最少(去掉偶发的 GC 等噪声)
    const moveToEnd = (): number => {
      at(0);
      at(big.length - 2);
      return cpuMs(() => at(big.length));
    };
    moveToEnd(); // 预热(首次调用含 JIT 编译)
    expect(Math.min(moveToEnd(), moveToEnd(), moveToEnd())).toBeLessThan(DISPATCH_CPU_BUDGET_MS);
    // 贴开头 `[`(向右配对)同样不卡
    at(2);
    expect(cpuMs(() => at(0))).toBeLessThan(DISPATCH_CPU_BUDGET_MS);
    expect(matchBrackets(v.state, big.length, -1)).toEqual({
      start: { from: big.length - 1, to: big.length },
      end: { from: 0, to: 1 },
      matched: true,
    });
  }, 60_000);
});
