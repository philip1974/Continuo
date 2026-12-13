// @vitest-environment jsdom
// BDD: editor-unicode-highlight / 编辑器(代码与 Markdown 源码)把双向控制 / 不可见字符显示出来,同形字加框
// (VSCode editor.renderControlCharacters + editor.unicodeHighlight.invisibleCharacters / ambiguousCharacters)。
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EditorState, StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import type { Extension } from '@codemirror/state';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { pickLanguage } from '../../panels/Editor/CodeEditor';
import {
  ambiguousCharacters,
  ambiguousLocaleKey,
  ambiguousLocaleKeys,
  shouldHighlightAmbiguous,
} from '../../panels/Editor/codemirror-unicode-highlight';
import { getLocale, setLocale, t } from '../../i18n';

let view: EditorView | null = null;
const originalLocale = getLocale();
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList; // jsdom 无此方法(重配置后的测量要用)
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
  vi.restoreAllMocks();
  setLocale(originalLocale);
});

// Markdown 源码模式 / 纯文本走编辑器真实的选语言(Markdown 的顶层语言是包着 Markdown 的 yaml-frontmatter)
const markdown = (): Extension => pickLanguage('note.md');
const plainText = (): Extension => pickLanguage('note.txt');

function mount(doc: string, lang: Extension = javascript()): HTMLElement {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  view = new EditorView({ state: EditorState.create({ doc, extensions: [codeEditorBasicSetup, lang] }), parent });
  return view.contentDOM;
}

const specialTitles = (root: HTMLElement) => [...root.querySelectorAll('.cm-specialChar')].map((e) => e.getAttribute('title'));

describe('双向控制 / 不可见字符显示为占位符(悬停给出码位)', () => {
  it.each([
    ['U+202A LRE', '‪'],
    ['U+202B RLE', '‫'],
    ['U+202C PDF', '‬'],
    ['U+2068 FSI', '⁨'],
    ['U+202E RLO(CodeMirror 原有)', '‮'],
    ['U+2060 WORD JOINER', '⁠'],
    ['U+2061 函数应用', '⁡'],
    ['U+3164 韩文填充符', 'ㅤ'],
    ['U+2800 盲文空白', '⠀'],
    ['U+E0041 tag 字符', '\u{e0041}'],
  ])('%s', (_name, ch) => {
    const root = mount(`const a = "x${ch}y";`);
    expect(specialTitles(root)).toHaveLength(1);
    expect(root.textContent).not.toContain(ch);
  });

  it('Markdown 源码同样显示', () => {
    const root = mount('# 标题‪\n\n正文⁨', markdown());
    expect(specialTitles(root)).toHaveLength(2);
  });

  it('ZWJ emoji、变体选择符、全角空格、不换行空格不替换(刻意:替换会破坏正常文字显示)', () => {
    const root = mount('const s = "👨‍👩 ❤️ 中　文 a b";');
    expect(specialTitles(root)).toEqual([]);
  });
});

describe('同形字加框', () => {
  const boxes = (root: HTMLElement) => [...root.querySelectorAll('.cm-ambiguousChar')].map((e) => e.textContent);

  it('混在 ASCII 标识符里的西里尔字母 / 全角字母加框,悬停说明易混的 ASCII 字符', () => {
    const root = mount('const pаssword = "Ａdmin";'); // а = U+0430,Ａ = U+FF21
    expect(boxes(root)).toEqual(['а', 'Ａ']);
    expect(root.querySelector('.cm-ambiguousChar')!.getAttribute('title')).toBe(
      t('panels.editor.unicode.ambiguous', { char: 'U+0430 "а"', ascii: 'U+0061 "a"' }),
    );
  });

  it('整个词都是外文(含明显非 ASCII 字符)时不标:中文里的全角标点、整段西里尔文', () => {
    const root = mount('// 中文（说明）\nconst s = "Привет мир";');
    expect(boxes(root)).toEqual([]);
  });

  it('Markdown / 纯文本不标(VSCode [markdown] / [plaintext] 默认关闭)', () => {
    setLocale('en'); // 英文界面 + 英文系统:集合含弯撇号 ’(_default)
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    expect(boxes(mount('pаssword', markdown()))).toEqual([]);
    expect(boxes(mount('pаssword', plainText()))).toEqual([]);
    // 第七十七轮审计:Markdown 源码模式的弯撇号 / 西里尔字母曾被加框(按语言名认 Markdown,源码模式是 yaml-frontmatter 包着)
    expect(boxes(mount('---\ntitle: x\n---\nit’s pаssword', markdown()))).toEqual([]);
    expect(boxes(mount('it’s', pickLanguage('note.mdx')))).toEqual([]);
    expect(boxes(mount('it’s', pickLanguage('anything', 'markdown')))).toEqual([]);
    expect(boxes(mount('const s = "it’s";'))).toEqual(['’']);
  });

  it('词规则(VSCode CodePointHighlighter)', () => {
    const map = ambiguousCharacters([]);
    expect(shouldHighlightAmbiguous('pаss', 1, map)).toBe(true);
    expect(shouldHighlightAmbiguous('Привет', 1, map)).toBe(false);
    expect(shouldHighlightAmbiguous('а', 0, map)).toBe(true); // 单个同形字(无明显外文)照标
  });
});

describe('同形字集合按界面语言 + 系统语言选(VSCode allowedLocales 默认 { _os, _vscode })', () => {
  const boxes = (root: HTMLElement) => [...root.querySelectorAll('.cm-ambiguousChar')].map((e) => e.textContent);
  const withSystem = (tag: string) => vi.spyOn(navigator, 'language', 'get').mockReturnValue(tag);

  it('语言标签归一到数据里的集合:地区 / 文字归并,无对应集合(英文、葡萄牙葡语、非法标签)→ 不算', () => {
    expect(['ja-JP', 'de-AT', 'fr', 'pt-BR', 'ru-RU', 'tr', 'pl', 'cs', 'es-MX', 'it', 'ko-KR'].map(ambiguousLocaleKey)).toEqual(
      ['ja', 'de', 'fr', 'pt-BR', 'ru', 'tr', 'pl', 'cs', 'es', 'it', 'ko'],
    );
    expect(['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant'].map(ambiguousLocaleKey)).toEqual(Array(4).fill('zh-hant'));
    expect(['zh-CN', 'zh', 'zh-SG', 'zh-Hans'].map(ambiguousLocaleKey)).toEqual(Array(4).fill('zh-hans'));
    expect(['en-US', 'en', 'pt-PT', 'ar', 'not a tag!', ''].map(ambiguousLocaleKey)).toEqual(Array(6).fill(null));
  });

  it('界面语言与系统语言各取一个集合,去重;英文界面不贡献集合', () => {
    expect(ambiguousLocaleKeys('en', 'ja-JP')).toEqual(['ja']);
    expect(ambiguousLocaleKeys('zh', 'zh-TW')).toEqual(['zh-hans', 'zh-hant']);
    expect(ambiguousLocaleKeys('zh', 'zh-CN')).toEqual(['zh-hans']);
    expect(ambiguousLocaleKeys('en', 'en-US')).toEqual([]);
  });

  it('VSCode AmbiguousCharacters.getInstance:多个集合取交集,一个都没有用 _default,都并上 _common', () => {
    const cp = (c: string) => c.codePointAt(0)!;
    expect(ambiguousCharacters([]).has(cp('ノ'))).toBe(true); // _default
    expect(ambiguousCharacters(['ja']).has(cp('ノ'))).toBe(false);
    expect(ambiguousCharacters(['zh-hans']).has(cp('‵'))).toBe(true);
    expect(ambiguousCharacters(['zh-hans', 'zh-hant']).has(cp('‵'))).toBe(false); // zh-hant 里不算易混 → 交集里没有
    expect(ambiguousCharacters(['ja']).has(cp('а'))).toBe(true); // _common 之外、各集合都有的西里尔字母照标
    expect(ambiguousCharacters(['ja']).has(0x2028)).toBe(true); // _common
  });

  it.each([
    ['日文系统:片假名ノ、全角括号', 'ja-JP', 'const s = "aノb（c）";', ['ノ', '（', '）']],
    ['德文系统:短破折号、低位引号', 'de-DE', 'const s = "a–b‚c";', ['–', '‚']],
    ['繁体中文系统:全角标点', 'zh-TW', 'const s = "a！b，c";', ['！', '，']],
  ])('%s 在英文界面下不再加框(英文系统照旧加框)', (_name, sys, doc, chars) => {
    setLocale('en');
    withSystem('en-US');
    expect(boxes(mount(doc))).toEqual(chars);
    view!.destroy();
    withSystem(sys);
    expect(boxes(mount(doc))).toEqual([]);
  });

  it('简体界面 + 繁体系统:简体集合里算易混、繁体里不算的字符(‵)不加框;简体系统照旧加框', () => {
    setLocale('zh');
    withSystem('zh-CN');
    expect(boxes(mount('const s = "a‵b";'))).toEqual(['‵']);
    view!.destroy();
    withSystem('zh-TW');
    expect(boxes(mount('const s = "a‵b";'))).toEqual([]);
  });
});

describe('方向标记 LRM / RLM / ALM(U+200E / 200F / 061C)', () => {
  const marks = (root: HTMLElement) => [...root.querySelectorAll('.cm-bidiMark')];

  it.each([
    ['LRM', '\u200e', 'Control character left-to-right mark'],
    ['RLM', '\u200f', 'Control character right-to-left mark'],
    ['ALM', '\u061c', 'Control character 0x61c'],
  ])('代码里替换成占位符(VSCode renderControlCharacters 同):%s', (_name, ch, title) => {
    const root = mount(`const a = "x${ch}1 + 2";`);
    expect(specialTitles(root)).toEqual([title]);
    expect(root.textContent).not.toContain(ch);
    expect(marks(root)).toEqual([]);
  });

  it.each([
    ['Markdown', markdown()],
    ['纯文本', plainText()],
    ['.mdx', pickLanguage('note.mdx')],
  ])('%s(希伯来文 / 阿拉伯文正文)保留字符(方向作用不变),只加框、悬停说明', (_name, lang) => {
    const root = mount('שלום\u200f! مرحبا\u061c (1)\u200e', lang as Extension);
    expect(specialTitles(root)).toEqual([]);
    expect(root.textContent).toBe('שלום\u200f! مرحبا\u061c (1)\u200e');
    expect(marks(root).map((e) => [e.textContent, e.getAttribute('title')])).toEqual([
      ['\u200f', 'Control character right-to-left mark'],
      ['\u061c', 'Control character 0x61c'],
      ['\u200e', 'Control character left-to-right mark'],
    ]);
  });

  it('Markdown 里的嵌入 / 覆盖 / 隔离字符照旧替换(Trojan Source)', () => {
    const root = mount('a\u202eb\u2066c\u2069d\u202ae', markdown());
    expect(specialTitles(root)).toHaveLength(4);
    expect(marks(root)).toEqual([]);
  });

  it('切换语言(代码 ↔ Markdown)后按新语言处理', () => {
    const root = mount('x\u200fy');
    expect(specialTitles(root)).toHaveLength(1);
    view!.dispatch({ effects: StateEffect.reconfigure.of([codeEditorBasicSetup, markdown()]) });
    expect(specialTitles(root)).toEqual([]);
    expect(marks(root)).toHaveLength(1);
  });
});
