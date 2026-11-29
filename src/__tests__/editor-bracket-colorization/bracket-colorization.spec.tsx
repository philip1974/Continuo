// @vitest-environment jsdom
// BDD: editor-bracket-colorization —— 括号对着色(VSCode editor.bracketPairColorization.enabled 默认开)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { StreamLanguage, ensureSyntaxTree, forceParsing, syntaxTree } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { languages } from '@codemirror/language-data';
import { readFileSync } from 'node:fs';
import path from 'node:path';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { useIndentationStore } from '../../panels/Editor/editor-indentation';
import { EDITOR_BRACKET_PAIR_COLORIZATION } from '../../plugins/settings/core-setting-specs';
import { bracketDecorations, coloredBrackets, STREAM_SCAN_LIMIT } from '../../panels/Editor/codemirror-bracket-colorization';
import { bootCorePlugins, shutdownCorePlugins } from '../../core-plugins';
import { coApp } from '../../plugins/co-app';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

/** 文本里每个被着色的括号:`字符@层级`,配不上的记 `字符!`。 */
function colors(doc: string, lang: Extension, from = 0, to = doc.length): string[] {
  const state = EditorState.create({ doc, extensions: [lang] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return coloredBrackets(state, from, to).map((b) => `${doc.slice(b.from, b.to)}${b.level === null ? '!' : `@${b.level}`}`);
}

describe('按嵌套层级着色(语法树语言)', () => {
  it('层级 = 外面包着的括号对数;一对括号两端同色', () => {
    expect(colors('f((a[0]) + {b: [1]})', javascript())).toEqual([
      '(@0', '(@1', '[@2', ']@2', ')@1', '{@1', '[@2', ']@2', '}@1', ')@0',
    ]);
  });

  it('字符串 / 注释 / 正则 / 模板字符串文字里的括号不着色;模板字符串 ${} 里的代码照常着色', () => {
    expect(colors('f("(", \'[\', /[(]/, `a(${g(1)}`) // (', javascript())).toEqual([
      '(@0', '${@1', '(@2', ')@2', '}@1', ')@0',
    ]);
    expect(colors('/* { */ a { b: "}" }', css())).toEqual(['{@0', '}@0']);
  });

  it('模板字符串插值 `${` `}` 是一对括号(VSCode typescript-basics brackets 含 ["${", "}"]),`${` 整个着色,里面的层级加一;SCSS `#{` 只算 `{`', () => {
    expect(colors('const s = `${a[0]}-${ {b: (1)} }`;', javascript({ typescript: true }))).toEqual([
      '${@0', '[@1', ']@1', '}@0', '${@0', '{@1', '(@2', ')@2', '}@1', '}@0',
    ]);
    expect(colors('`${`${x}`}`', javascript())).toEqual(['${@0', '${@1', '}@1', '}@0']);
  });

  it('SCSS 插值 `#{…}`:只给 `{` `}` 着色(VSCode scss 括号表只有 `{`)', async () => {
    const scss = await languages.find((l) => l.name === 'SCSS')!.load();
    expect(colors('.a-#{$x} { b: c(#{$y}); }', scss)).toEqual(['{@0', '}@0', '{@0', '(@1', '{@2', '}@2', ')@1', '}@0']);
  });

  it('多出来的右括号、没有右括号的左括号用错误色(VSCode unexpectedBracket)', () => {
    expect(colors('f(a))', javascript())).toEqual(['(@0', ')@0', ')!']);
    expect(colors('f(a', javascript())).toEqual(['(!']);
  });

  it('只算可视范围:范围外的括号不出结果,但层级仍按全文结构算;范围内的左括号在范围外闭合仍算配上', () => {
    const doc = '{"a": [[1, 2], [3, [4]]]}';
    const inner = doc.indexOf('[4]');
    expect(colors(doc, json(), inner, inner + 1)).toEqual(['[@3']);
    expect(colors(doc, json(), 0, 1)).toEqual(['{@0']);
  });

  it('语法树尚未解析到文档末尾(大文件只解析到可视范围后一段):远处才闭合的左括号按层级着色,不误标成配不上', () => {
    const doc = `f(\n${'  a,\n'.repeat(200_000)})`;
    const state = EditorState.create({ doc, extensions: [javascript()] });
    expect(syntaxTree(state).length).toBeLessThan(doc.length);
    expect(coloredBrackets(state, 0, 2)).toEqual([{ from: 1, to: 2, level: 0 }]);
  });

  it('JSON / CSS 同样着色', () => {
    expect(colors('{"a": [1]}', json())).toEqual(['{@0', '[@1', ']@1', '}@0']);
    expect(colors('a { b: rgb(1 2 3) }', css())).toEqual(['{@0', '(@1', ')@1', '}@0']);
  });
});

describe('超长行', () => {
  it('第 10000 列之后的括号不着色(VSCode stopRenderingLineAfter 默认 10000,之后不渲染文字)', () => {
    const cols = (repeat: number): number[] => {
      const doc = `f(${'1,'.repeat(repeat)}(2), 3)`;
      const view = new EditorView({ state: EditorState.create({ doc, extensions: [javascript()] }) });
      forceParsing(view, doc.length, 5000);
      const state = view.state;
      view.destroy();
      const out: number[] = [];
      bracketDecorations(state, [{ from: 0, to: doc.length }]).between(0, doc.length, (from) => void out.push(from));
      return out;
    };
    expect(cols(4_990)).toEqual([1, 9982, 9984, 9988]);
    expect(cols(5_000)).toEqual([1]);
  });
});

describe('旧式模式(StreamLanguage,语法树扁平)按字符扫描', () => {
  // 极简的旧式模式:双引号字符串、# 注释,其余逐字符
  const mini = StreamLanguage.define({
    token(stream) {
      if (stream.match(/^"[^"]*"/)) return 'string';
      if (stream.match(/^#.*/)) return 'comment';
      stream.next();
      return null;
    },
  });

  it('层级 / 配对同语法树语言;字符串与注释里的括号跳过', () => {
    expect(colors('f(a["(", [1]]) # )', mini)).toEqual(['(@0', '[@1', '[@2', ']@2', ']@1', ')@0']);
    expect(colors('a) (', mini)).toEqual([')!', '(!']);
  });

  it(`文档超过 ${STREAM_SCAN_LIMIT} 字符不着色(无树结构,整篇扫描代价随长度增长)`, () => {
    expect(colors(`(${' '.repeat(STREAM_SCAN_LIMIT)})`, mini, 0, 1)).toEqual([]);
  });
});

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
  useSettingsValuesStore.setState({ values: {} });
  useIndentationStore.setState({ byTab: new Map() });
});
afterEach(() => {
  useEditorStore.setState({ tabs: [] });
  cleanup();
});

/**
 * 把视图的语法树解析到文末并让插件看到(空事务带出新树):层级按语法树算,CodeMirror 首次 / 编辑后的解析有时间预算(约 20ms),
 * 高负载下预算内解析不完、剩下的交给空闲回调 —— 同步断言着色前先等解析完,不赌预算。
 */
function parsed(view: EditorView): EditorView {
  ensureSyntaxTree(view.state, view.state.doc.length, 5000);
  act(() => view.dispatch({}));
  return view;
}

function open(p: string, content: string, forceLanguage?: 'markdown'): EditorView {
  useEditorStore.getState().openTab(createTab(p, content));
  render(<CodeEditor tabId={p} value={content} fileName={p.slice(p.lastIndexOf('/') + 1)} forceLanguage={forceLanguage} />);
  return parsed(useEditorStore.getState().viewRefs.get(p) as EditorView);
}

/** 渲染出的括号及其类名(cm-bracket-1..3 / cm-bracket-unexpected)。 */
const rendered = (view: EditorView): string[] =>
  [...view.contentDOM.querySelectorAll('[class*="cm-bracket-"]')].map(
    (el) => `${el.textContent}:${[...el.classList].find((c) => c.startsWith('cm-bracket-'))}`,
  );

describe('代码编辑器里', () => {
  it('默认开:三色循环(第 4 层回到第 1 色),不配对用 cm-bracket-unexpected', () => {
    const view = open('/w/a.ts', 'f([{(x)}]);\n)');
    expect(rendered(view)).toEqual([
      '(:cm-bracket-1', '[:cm-bracket-2', '{:cm-bracket-3', '(:cm-bracket-1',
      '):cm-bracket-1', '}:cm-bracket-3', ']:cm-bracket-2', '):cm-bracket-1', '):cm-bracket-unexpected',
    ]);
  });

  it('模板字符串:`${` 整个与 `}` 同色,插值里的括号层级加一', () => {
    const view = open('/w/t.ts', 'f(`${g(1)}`);');
    expect(rendered(view)).toEqual([
      '(:cm-bracket-1', '${:cm-bracket-2', '(:cm-bracket-3', '):cm-bracket-3', '}:cm-bracket-2', '):cm-bracket-1',
    ]);
  });

  it('Markdown 源码模式:正文的括号不着色(VSCode Markdown colorizedBracketPairs 为空);代码块源码模式不按语言解析,同样不着色', () => {
    const view = open('/w/n.md', '[link](x) (a)\n\n```js\nf(a[0])\n```\n', 'markdown');
    expect(rendered(view)).toEqual([]);
  });

  it('关掉设置 → 即时去掉(同一个视图);再开恢复', () => {
    const view = open('/w/a.ts', 'f(a)');
    expect(rendered(view)).toHaveLength(2);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_BRACKET_PAIR_COLORIZATION.id, false));
    expect(useEditorStore.getState().viewRefs.get('/w/a.ts')).toBe(view);
    expect(rendered(view)).toEqual([]);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_BRACKET_PAIR_COLORIZATION.id, true));
    expect(rendered(view)).toHaveLength(2);
  });

  it('编辑后随之重算:补上右括号,原来的错误色变成层级色', () => {
    const view = open('/w/a.ts', 'f(a');
    expect(rendered(view)).toEqual(['(:cm-bracket-unexpected']);
    act(() => view.dispatch({ changes: { from: 3, insert: ')' } }));
    parsed(view);
    expect(rendered(view)).toEqual(['(:cm-bracket-1', '):cm-bracket-1']);
  });
});

describe('颜色 token 与设置项', () => {
  const css = readFileSync(path.resolve(__dirname, '../../styles/theme.css'), 'utf8');

  it('--md-bracket-1..3 / --md-bracket-unexpected 在 :root / .dark / .hc-black / .hc-light 都给值', () => {
    for (const sel of [':root', '.dark', '.hc-black', '.hc-light']) {
      const re = new RegExp(`\\n${sel.replace('.', '\\.')} \\{([\\s\\S]*?)\\n\\}`, 'g');
      const blocks = [...css.matchAll(re)].map((m) => m[1]!).join('\n');
      for (const name of ['bracket-1', 'bracket-2', 'bracket-3', 'bracket-unexpected']) {
        expect(blocks, `${sel} --md-${name}`).toMatch(new RegExp(`--md-${name}: #[0-9a-f]{6};`));
      }
    }
  });

  it('设置 editor.bracketPairColorization.enabled:编辑器 → 外观,布尔,默认开;三语', () => {
    expect(EDITOR_BRACKET_PAIR_COLORIZATION).toMatchObject({
      id: 'editor.bracketPairColorization.enabled',
      category: 'editor',
      type: 'boolean',
      default: true,
    });
    bootCorePlugins();
    try {
      expect(coApp.settingItems.get(EDITOR_BRACKET_PAIR_COLORIZATION.id)).toBeDefined();
    } finally {
      shutdownCorePlugins();
    }
    const k = 'settings.editor.bracket_pair_colorization.desc' as const;
    expect(en[k]).toBe('Controls whether bracket pair colorization is enabled or not.');
    expect(zh[k]).toBe('控制是否启用括号对着色。');
    expect(ko[k]).toBe('대괄호 쌍 색 지정을 사용할지 여부를 제어합니다.');
  });
});
