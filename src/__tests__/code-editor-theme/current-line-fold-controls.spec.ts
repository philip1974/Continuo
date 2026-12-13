// @vitest-environment jsdom
// 当前行高亮与折叠控件(对齐 VSCode 默认:renderLineHighlight 'line'、showFoldingControls 'mouseover')。见同目录 README.md。
// 真实计算样式见 tests/e2e/editor-current-line-fold-controls.spec.ts。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { basicSetup } from 'codemirror';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { foldEffect, unfoldEffect } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { afterEach, describe, expect, it } from 'vitest';
import { codeEditorTheme, markdownCodeBlockTheme } from '../../panels/Editor/code-editor-theme';
import { foldedLineClasses } from '../../panels/Editor/codemirror-fold-controls';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { mergeConflicts } from '../../panels/Editor/codemirror-merge-conflict';
import { debugDecorationsExtension } from '../../panels/Editor/decorations/debug-decorations';
import { conflictDiffTheme } from '../../panels/Editor/ConflictDiffPanel';

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) {
    v.dom.remove();
    v.destroy();
  }
});

const DOC = 'function f() {\n  return 1;\n}\nconst a = 2;\n';

function mount(theme: Extension, doc = DOC): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [basicSetup, javascript(), theme, EditorState.allowMultipleSelections.of(true)],
    }),
  });
  views.push(view);
  return view;
}

/** 当前文档里 CodeMirror 注入的全部样式文本。 */
function injectedCss(): string {
  const fromTags = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
  const adopted = (document.adoptedStyleSheets ?? [])
    .flatMap((sheet) => [...sheet.cssRules].map((r) => r.cssText))
    .join('\n');
  return `${fromTags}\n${adopted}`;
}

const gated = (view: EditorView) => view.dom.classList.contains('cm-selectionNotEmpty');

describe('当前行:所有选区为空时才画内容区底色(VSCode currentLineHighlight _shouldRenderInContent)', () => {
  for (const [name, theme] of [
    ['代码编辑器(暗)', codeEditorTheme('dark')],
    ['代码编辑器(亮)', codeEditorTheme('light')],
    ['Markdown 代码块', markdownCodeBlockTheme],
  ] as const) {
    it(`${name}:空选区不带 cm-selectionNotEmpty;任一选区非空即带(多光标里只一个非空也算);收回空选区后去掉`, () => {
      const view = mount(theme);
      expect(gated(view)).toBe(false);
      view.dispatch({ selection: EditorSelection.single(0, 8) });
      expect(gated(view)).toBe(true);
      // 当前行号仍随光标标出(行号栏不受选区影响)
      expect(view.dom.querySelector('.cm-activeLineGutter')).not.toBeNull();
      view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.range(20, 25)]) });
      expect(gated(view)).toBe(true);
      view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(20)]) });
      expect(gated(view)).toBe(false);
    });
  }

  it('样式:当前行底色只在不带 cm-selectionNotEmpty / cm-noActiveLine、非高对比度时画;行号栏当前行不画底色、只换行号色', () => {
    mount(codeEditorTheme('dark'));
    const css = injectedCss();
    expect(css).toMatch(
      /:where\(:root:not\(\.hc-black\):not\(\.hc-light\)\) \S+:where\(:not\(\.cm-selectionNotEmpty\):not\(\.cm-noActiveLine\)\) \.cm-activeLine\s*\{\s*background-image: linear-gradient\(var\(--md-state-hover\), var\(--md-state-hover\)\)/,
    );
    // 不再靠「有选区时把当前行刷成透明」实现(那会连同行上的查找范围 / 合并冲突等整行底色一起刷掉)
    expect(css).not.toMatch(/\.cm-selectionNotEmpty[^{]*\.cm-activeLine[^{]*\{\s*background-color: transparent/);
    // 条件不成立时只是盖掉 CodeMirror 基础主题的默认当前行底色(同优先级,不压整行装饰)
    expect(css).toMatch(/\S+ \.cm-activeLine\s*\{\s*background-color: transparent/);
    const gutter = /\.cm-activeLineGutter\s*\{([^}]*)\}/g;
    const bodies = [...css.matchAll(gutter)].map((m) => m[1]!).filter((b) => b.includes('--md-on-surface-variant'));
    expect(bodies.length).toBeGreaterThan(0); // 亮 / 暗各注入一份
    for (const b of bodies) expect(b).toMatch(/background-color: transparent/);
    expect(css).not.toMatch(/\.cm-activeLineGutter\s*\{[^}]*--md-state-hover/);
  });

  it('多光标:只有主光标所在行的行号高亮(VSCode lineNumbers.ts 只取主光标),内容区当前行仍按所有光标', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: DOC,
        extensions: [codeEditorBasicSetup, codeEditorTheme('dark'), EditorState.allowMultipleSelections.of(true)],
      }),
    });
    views.push(view);
    const activeNumbers = () =>
      [...view.dom.querySelectorAll('.cm-lineNumbers .cm-activeLineGutter')].map((el) => el.textContent);
    // 主光标在第 4 行,另有光标在第 1、2 行
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(16), EditorSelection.cursor(30)], 2),
    });
    expect(activeNumbers()).toEqual(['4']);
    expect(view.dom.querySelectorAll('.cm-activeLine')).toHaveLength(3);
    // 主光标换到第 1 行
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(30)], 0) });
    expect(activeNumbers()).toEqual(['1']);
  });

});

/**
 * 同一行上的多种整行装饰(VSCode 各画一层半透明块,叠加后都可见):基底类(合并冲突块、比较视图差异行、调试执行行)用
 * background-color;覆盖层类(当前行、在选区中查找的范围)用 background-image 的单色渐变,画在 background-color 之上,
 * 互不覆盖。当前行与查找范围同在一行时由组合规则一次画两层。
 */
describe('整行装饰分两层:基底 background-color + 覆盖层 background-image,同一行两种颜色都可见', () => {
  /** 当前主题 + 合并冲突 + 调试装饰 + 比较视图差异配色注入的规则,加上 high-contrast.css。 */
  function allRules(): { selector: string; body: string }[] {
    mount([
      codeEditorTheme('dark'),
      mergeConflicts({ decorators: () => true, codeLens: () => false }),
      debugDecorationsExtension(),
      conflictDiffTheme,
    ]);
    mount(markdownCodeBlockTheme);
    const hc = readFileSync(resolve(__dirname, '../../styles/high-contrast.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
    return [...`${injectedCss()}\n${hc}`.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) =>
      splitTopLevel(m[1]!).map((selector) => ({ selector, body: m[2]! })),
    );
  }
  /** 选择器的最后一个复合选择器(作用在哪个元素上)含某类。 */
  const targets = (selector: string, cls: string) => new RegExp(`\\.${cls}(?![\\w-])[^\\s>+~]*$`).test(selector);
  const OVERLAYS = ['cm-activeLine', 'cm-findScope'];
  const BASES: [string, RegExp][] = [
    ['合并冲突块', /\.cm-merge-(current|incoming|common)-(content|header)$/],
    ['比较视图差异行', /\.cm-changedLine$/],
    ['调试执行行', /\.cm-debug-exec-line$/],
  ];
  const SHORTHAND = /(^|[;{\s])background\s*:/;

  it('覆盖层(当前行 / 查找范围)只用 background-image 画色;唯一的 background-color 是盖掉 CodeMirror 默认当前行底色的 transparent', () => {
    const rules = allRules();
    // CodeMirror 基础主题自带的默认当前行色(#cceeff44 / #99eeff33)由编辑器主题同优先级的 transparent 盖掉,不算
    const overlay = rules.filter((r) => OVERLAYS.some((c) => targets(r.selector, c)) && !/#cceeff44|#99eeff33/.test(r.body));
    for (const r of overlay) {
      expect(r.body, r.selector).not.toMatch(SHORTHAND);
      const bg = /background-color:\s*([^;]+)/.exec(r.body);
      if (bg) expect(bg[1]!.trim(), r.selector).toBe('transparent');
    }
    // 查找范围不设 background-color(否则与基底类争同一个属性,冲突块里只能剩一种颜色)
    for (const r of overlay.filter((x) => targets(x.selector, 'cm-findScope'))) expect(r.body, r.selector).not.toMatch(/background-color/);
    const image = (body: string) => /background-image:\s*([^;]+)/.exec(body)?.[1]!.trim();
    const scope = overlay.find((r) => /\s\.cm-findScope$/.test(r.selector) && /background-image/.test(r.body));
    expect(image(scope!.body)).toMatch(/^linear-gradient\(/);
    // 当前行与查找范围同一行:组合规则两层都画,查找范围在上(VSCode 装饰层在当前行层之上)
    const both = overlay.find((r) => /\.cm-activeLine\.cm-findScope$/.test(r.selector));
    expect(image(both!.body)).toBe(`${image(scope!.body)}, linear-gradient(var(--md-state-hover), var(--md-state-hover))`);
    // 组合规则与当前行底色同一个条件(无选区 / 非 cm-noActiveLine / 非 HC)
    expect(both!.selector).toMatch(/^:where\(:root:not\(\.hc-black\):not\(\.hc-light\)\) \S+:where\(:not\(\.cm-selectionNotEmpty\):not\(\.cm-noActiveLine\)\) /);
  });

  for (const [name, base] of BASES) {
    for (const overlay of OVERLAYS) {
      it(`${name} × ${overlay === 'cm-activeLine' ? '当前行' : '查找范围'}:基底用 background-color,且优先级高于覆盖层上任何 background-color 规则`, () => {
        const rules = allRules();
        const bases = rules.filter((r) => base.test(r.selector) && /background-color/.test(r.body));
        expect(bases.length).toBeGreaterThan(0);
        for (const b of bases) {
          expect(b.body, b.selector).not.toMatch(/background-image/);
          expect(b.body, b.selector).not.toMatch(SHORTHAND);
        }
        const overlayBg = rules.filter((r) => targets(r.selector, overlay) && /background-color/.test(r.body));
        for (const b of bases) {
          for (const o of overlayBg) {
            expect(compare(specificity(b.selector), specificity(o.selector)), `${b.selector} vs ${o.selector}`).toBeGreaterThan(0);
          }
        }
      });
    }
  }
});

/** 顶层逗号分割(括号内的逗号不算)。 */
function splitTopLevel(list: string): string[] {
  let depth = 0;
  let cur = '';
  const parts: string[] = [];
  for (const ch of list) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim().replace(/\s+/g, ' '));
      cur = '';
    } else cur += ch;
  }
  parts.push(cur.trim().replace(/\s+/g, ' '));
  return parts.filter((p) => p && !p.startsWith('@'));
}

type Spec = [number, number, number];
const compare = (a: Spec, b: Spec) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** CSS 选择器优先级(够用的子集:id / 类 / 属性 / 伪类 / 类型;:where 为 0,:is / :not 取参数里最大的)。 */
function specificity(sel: string): Spec {
  const out: Spec = [0, 0, 0];
  let i = 0;
  while (i < sel.length) {
    const fn = /^:(where|is|not)\(/.exec(sel.slice(i));
    if (fn) {
      let depth = 1;
      let j = i + fn[0].length;
      for (; j < sel.length && depth > 0; j++) {
        if (sel[j] === '(') depth++;
        if (sel[j] === ')') depth--;
      }
      const inner = sel.slice(i + fn[0].length, j - 1);
      if (fn[1] !== 'where') {
        const max = splitTopLevel(inner).map(specificity).sort(compare).pop() ?? [0, 0, 0];
        for (const k of [0, 1, 2] as const) out[k] += max[k];
      }
      i = j;
      continue;
    }
    // 类名含 CodeMirror 主题作用域类(如 .ͼ1,非 ASCII)
    const tok = /^(#[\w-]+|\.[^\s.#:[>+~(),]+|\[[^\]]*\]|::?[\w-]+|[a-zA-Z][\w-]*|.)/.exec(sel.slice(i))![0];
    if (tok.startsWith('#')) out[0]++;
    else if (tok.startsWith('.') || tok.startsWith('[') || (tok.startsWith(':') && !tok.startsWith('::'))) out[1]++;
    else if (tok.startsWith('::') || /^[a-zA-Z]/.test(tok)) out[2]++;
    i += tok.length;
  }
  return out;
}

describe('折叠控件:展开态只在鼠标停在行号栏时显示,已折叠的一直显示(VSCode showFoldingControls 默认 mouseover)', () => {
  const foldMarkerOf = (view: EditorView, line: number) =>
    view.dom.querySelectorAll<HTMLElement>('.cm-foldGutter .cm-gutterElement')[line] ?? null;

  it('折起的行的 gutter 元素带 cm-foldClosed,展开后去掉;编辑后随行移动', () => {
    const view = mount(codeEditorTheme('dark'));
    // 第 0 个 gutter 元素是测宽用的 spacer;第 1 个 = 第 1 行
    expect(view.dom.querySelector('.cm-foldClosed')).toBeNull();
    const range = { from: DOC.indexOf('{') + 1, to: DOC.indexOf('}') };
    view.dispatch({ effects: foldEffect.of(range) });
    expect(foldMarkerOf(view, 1)!.classList.contains('cm-foldClosed')).toBe(true);
    expect(view.dom.querySelectorAll('.cm-foldGutter .cm-foldClosed')).toHaveLength(1);
    // 文首插入一行:标记跟着折叠移到第 2 行
    view.dispatch({ changes: { from: 0, insert: '// x\n' } });
    expect(foldMarkerOf(view, 2)!.classList.contains('cm-foldClosed')).toBe(true);
    expect(view.dom.querySelectorAll('.cm-foldGutter .cm-foldClosed')).toHaveLength(1);
    view.dispatch({ effects: unfoldEffect.of({ from: range.from + 5, to: range.to + 5 }) });
    expect(view.dom.querySelector('.cm-foldClosed')).toBeNull();
  });

  it('大量嵌套折叠一次倒序加入(全部折叠的做法):每个折叠头行都标出,不因遍历顺序出错', () => {
    const classes = Array.from({ length: 300 }, (_, i) => `class C${i} {\n  m() {\n    x();\n  }\n}\n`).join('');
    const view = mount(codeEditorTheme('dark'), classes);
    const ranges: { from: number; to: number }[] = [];
    for (let i = 0; i < 300; i++) {
      const line = 1 + i * 5;
      const head = view.state.doc.line(line);
      const inner = view.state.doc.line(line + 1);
      ranges.push({ from: head.to, to: view.state.doc.line(line + 4).from });
      ranges.push({ from: inner.to, to: view.state.doc.line(line + 3).to - 1 });
    }
    view.dispatch({ effects: ranges.map((r) => foldEffect.of(r)).reverse() });
    // 每个类头与方法头各一个
    let n = 0;
    for (let it = view.state.field(foldedLineClasses).gutter.iter(); it.value; it.next()) n++;
    expect(n).toBe(600);
    expect(view.state.field(foldedLineClasses).lines.size).toBe(600);
  });

  it('已折叠区域首行整行加 cm-foldedLine(VSCode editor.foldingHighlight 默认开:folded-background 整行装饰),展开后去掉', () => {
    const view = mount(codeEditorTheme('dark'));
    const lines = () => [...view.contentDOM.querySelectorAll('.cm-line')];
    expect(view.contentDOM.querySelector('.cm-foldedLine')).toBeNull();
    const range = { from: DOC.indexOf('{') + 1, to: DOC.indexOf('}') };
    view.dispatch({ effects: foldEffect.of(range) });
    const folded = lines().filter((l) => l.classList.contains('cm-foldedLine'));
    expect(folded).toHaveLength(1);
    expect(folded[0]!.textContent).toContain('function f()');
    view.dispatch({ effects: unfoldEffect.of(range) });
    expect(view.contentDOM.querySelector('.cm-foldedLine')).toBeNull();
  });

  it('样式:折叠首行底色取 --md-editor-fold-background(background-color),排在当前行的 transparent 之后、不压冲突等基底类', () => {
    mount(codeEditorTheme('dark'));
    const css = injectedCss();
    const rule = /(\S+) \.cm-foldedLine\s*\{\s*background-color: var\(--md-editor-fold-background\)/.exec(css);
    expect(rule).not.toBeNull();
    const scope = rule![1]!;
    // 同一主题里 `.cm-activeLine { transparent }` 与本规则同为 0,2,0:后出现者胜
    expect(css.indexOf(`${scope} .cm-activeLine {background-color: transparent`)).toBeGreaterThanOrEqual(0);
    expect(css.indexOf(`${scope} .cm-activeLine {background-color: transparent`)).toBeLessThan(rule!.index);
  });

  it('样式:标记默认透明(0.5s 渐变,减少动态效果时不渐变),行号栏悬停或已折叠时不透明', () => {
    mount(codeEditorTheme('light'));
    const css = injectedCss();
    expect(css).toMatch(/\.cm-foldGutter \.cm-gutterElement > span\s*\{\s*opacity: 0;\s*transition: opacity 0\.5s/);
    expect(css).toMatch(
      /\.cm-gutters:hover \.cm-foldGutter \.cm-gutterElement > span,\s*\S+ \.cm-foldGutter \.cm-gutterElement\.cm-foldClosed > span\s*\{\s*opacity: 1/,
    );
    expect(css).toMatch(/prefers-reduced-motion: reduce[^{]*\{[^{]*\.cm-foldGutter \.cm-gutterElement > span\s*\{\s*transition: none/);
  });
});
