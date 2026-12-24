// @vitest-environment jsdom
// 代码编辑器按文件名选语言:TS 泛型箭头函数不打断高亮;常见语言按 language-data 懒加载高亮(BDD: README.md)。
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { ensureSyntaxTree, language, type LanguageSupport, type LanguageDescription } from '@codemirror/language';
import { CodeEditor, languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';
import { ThemeContext } from '../../theme/ThemeProvider';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  // basicSetup 里括号对着色 / 颜色装饰器读设置并订阅变化
  getStoredSettingValue: () => undefined,
  useSettingsValuesStore: { subscribe: () => () => {} },
}));

// jsdom 没有 Range 的布局接口:CodeMirror 的异步测量(rAF)在高负载下赶上断言前触发会 console.error
// 「textRange(...).getClientRects is not a function」,让「加载中卸载不报错」偶发失败。与其它编辑器规范同样补上。
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

function nodeNames(doc: string, lang: Extension): string[] {
  const state = EditorState.create({ doc, extensions: [lang] });
  const tree = ensureSyntaxTree(state, state.doc.length, 5000);
  const names: string[] = [];
  tree?.iterate({ enter: (n) => void names.push(n.name) });
  return names;
}

function Editor({ fileName, value }: { fileName: string; value: string }) {
  return (
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <CodeEditor tabId="/tab" value={value} fileName={fileName} />
    </ThemeContext.Provider>
  );
}

async function mount(fileName: string, value: string) {
  const utils = render(<Editor fileName={fileName} value={value} />);
  await act(async () => {});
  const el = utils.container.querySelector<HTMLElement>('.cm-editor');
  if (!el) throw new Error('no .cm-editor');
  return { ...utils, view: EditorView.findFromDOM(el)! };
}

const languageName = (view: EditorView): string | undefined => view.state.facet(language)?.name;

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TypeScript / JavaScript 的 JSX 配置按扩展名区分', () => {
  const GENERIC_ARROW = 'const id = <T>(x: T): T => x;\nconst y: number = 1;\n';

  it.each(['gen.ts', 'gen.mts', 'gen.cts', 'GEN.TS'])('%s:泛型箭头函数按 TypeScript 解析,无语法错误,后续代码照常解析', (file) => {
    const names = nodeNames(GENERIC_ARROW, pickLanguage(file));
    expect(names).not.toContain('⚠');
    expect(names).toContain('ArrowFunction');
    expect(names).toContain('TypeParamList');
    expect(names.filter((n) => n === 'VariableDeclaration')).toHaveLength(2);
  });

  it.each(['view.tsx', 'view.jsx', 'view.js'])('%s:JSX 标签按 JSX 解析', (file) => {
    expect(nodeNames('const a = <div className="x">hi</div>;\n', pickLanguage(file))).toContain('JSXElement');
  });

  it.each(['m.mjs', 'c.cjs'])('%s:纯 JavaScript(不开 JSX / TypeScript)', (file) => {
    const names = nodeNames('const a = (x) => x + 1;\n', pickLanguage(file));
    expect(names).not.toContain('⚠');
    expect(nodeNames('const a = <div>hi</div>;\n', pickLanguage(file))).not.toContain('JSXElement');
    expect(nodeNames('const id = <T>(x: T): T => x;\n', pickLanguage(file))).not.toContain('TypeParamList');
  });
});

describe('同步给出的语言', () => {
  it('.jsonc / .json5 按 JSON 解析(注释不着色,其余照常)', () => {
    for (const file of ['settings.jsonc', 'a.json5']) {
      const names = nodeNames('{\n  // c\n  "a": [1, "x"]\n}\n', pickLanguage(file));
      expect(names).toContain('Property');
      expect(names).toContain('Array');
    }
  });

  it('.mdx 按 Markdown + frontmatter 解析', () => {
    const names = nodeNames('---\ntitle: T\n---\n\n# H\n', pickLanguage('page.mdx'));
    expect(names).toContain('ATXHeading1');
    expect(names).not.toContain('SetextHeading2');
  });

  // 文首 `---` 后面再没有 `---`:是分隔线,不是 frontmatter(CommonMark;VSCode markdown-it-front-matter 同要求闭栏;大纲
  // findYamlFrontmatter 同口径)。此前整篇当 YAML:标题不能折叠、没有 Markdown 高亮,⌘/ 插入 YAML 注释 `# ` 把正文改成标题
  it('文首 `---` 没有闭栏 → 整篇按 Markdown(分隔线 + 标题可折叠);有闭栏照旧按 frontmatter', async () => {
    const { foldable } = await import('@codemirror/language');
    const doc = '---\n\n# Title\n\nSome *text*\n\n## Sec\n\nmore\n';
    const names = nodeNames(doc, pickLanguage('a.md'));
    expect(names).toContain('HorizontalRule');
    expect(names).toContain('ATXHeading1');
    expect(names).toContain('ATXHeading2');
    expect(names).not.toContain('Comment');
    const state = EditorState.create({ doc, extensions: [pickLanguage('a.md')] });
    ensureSyntaxTree(state, state.doc.length, 5000);
    expect(foldable(state, state.doc.line(3).from, state.doc.line(3).to)).not.toBeNull();
    const closed = nodeNames('---\nx: 1\n---\n\n# H\n', pickLanguage('a.md'));
    expect(closed).toContain('ATXHeading1');
    expect(closed).not.toContain('HorizontalRule');
    // ⌘/ 在正文行用 Markdown 的注释(不是 YAML 的 `# `)
    const { toggleComment } = await import('@codemirror/commands');
    let s1 = EditorState.create({ doc, selection: { anchor: state.doc.line(5).from }, extensions: [pickLanguage('a.md')] });
    ensureSyntaxTree(s1, s1.doc.length, 5000);
    toggleComment({ state: s1, dispatch: (tr) => void (s1 = tr.state) });
    expect(s1.doc.line(5).text).toBe('<!-- Some *text* -->');
    // 之后补上闭栏(增量重解析)→ 变回 frontmatter
    const s2 = state.update({ changes: { from: 4, insert: 'x: 1\n---\n' } }).state;
    const tree = ensureSyntaxTree(s2, s2.doc.length, 5000)!;
    const after: string[] = [];
    tree.iterate({ enter: (n) => void after.push(n.name) });
    expect(after).not.toContain('HorizontalRule');
    expect(after.filter((n) => n === 'DashLine')).toHaveLength(2);
    expect(after).toContain('BlockMapping');
  });

  // 两种文法互不复用旧树片段:补上 / 删掉闭栏后增量解析的树与从头解析相同
  it('文首 `---` 补上 / 删掉闭栏:增量解析的树与从头解析相同', () => {
    const tree = (st: EditorState): string => {
      const names: string[] = [];
      ensureSyntaxTree(st, st.doc.length, 5000)!.iterate({ enter: (n) => void names.push(`${n.name}@${n.from}`) });
      return names.join(' ');
    };
    const fresh = (doc: string): string => tree(EditorState.create({ doc, extensions: [pickLanguage('a.md')] }));
    let st = EditorState.create({ doc: '---\nx: 1\n\n# T\n\ntext\n', extensions: [pickLanguage('a.md')] });
    tree(st);
    st = st.update({ changes: { from: 9, insert: '---\n' } }).state; // 补上闭栏
    expect(tree(st)).toBe(fresh(st.doc.toString()));
    st = st.update({ changes: { from: 9, to: 13 } }).state; // 再删掉
    expect(tree(st)).toBe(fresh(st.doc.toString()));
  });

  it('认不出的文件 → 纯文本(不挂语言,只带 plaintext 的语言配置),同步语言不经语言表', () => {
    expect(EditorState.create({ extensions: pickLanguage('README') }).facet(language)).toBeNull();
    expect(languageDescriptionFor('README')).toBeNull();
    expect(languageDescriptionFor('notes.unknown')).toBeNull();
    for (const f of ['a.ts', 'a.tsx', 'a.js', 'a.json', 'a.jsonc', 'a.css', 'a.html', 'a.md', 'a.mdx']) {
      expect(languageDescriptionFor(f), f).toBeNull();
    }
  });
});

describe('常见语言按 language-data 语言表匹配(与 Markdown 代码块同源)', () => {
  it.each([
    ['main.py', 'Python'],
    ['/repo/src/main.go', 'Go'],
    ['lib.rs', 'Rust'],
    ['ci.yaml', 'YAML'],
    ['ci.yml', 'YAML'],
    ['Cargo.toml', 'TOML'],
    ['run.sh', 'Shell'],
    ['style.scss', 'SCSS'],
    ['q.sql', 'SQL'],
    ['pom.xml', 'XML'],
    ['App.java', 'Java'],
    ['main.c', 'C'],
    ['App.vue', 'Vue'],
    ['MAIN.PY', 'Python'],
    ['C:\\repo\\main.py', 'Python'],
  ])('%s → %s', (file, name) => {
    expect(languageDescriptionFor(file)?.name).toBe(name);
  });

  it.each([
    ['Dockerfile', 'Dockerfile'],
    ['/repo/Dockerfile.dev', 'Dockerfile'],
    ['app.dockerfile', 'Dockerfile'],
    ['Containerfile', 'Dockerfile'],
    ['.env', 'Properties files'],
    ['/repo/.env.local', 'Properties files'],
    ['.zshrc', 'Shell'],
    ['.bashrc', 'Shell'],
    ['.profile', 'Shell'],
    ['init.zsh', 'Shell'],
    ['Makefile', 'Shell'],
    ['GNUmakefile', 'Shell'],
    ['rules.mk', 'Shell'],
  ])('补充文件名:%s → %s', (file, name) => {
    expect(languageDescriptionFor(file)?.name).toBe(name);
  });
  // VSCode getAssociationByPath:完整文件名 > 文件名模式 > 扩展名(此前同步内置语言的扩展名先认:Dockerfile.json → JSON)
  it.each([
    ['/p/Dockerfile.json', 'Dockerfile'],
    ['/p/.env.json', 'Properties files'],
    // VSCode objective-c 登记 .m(语言表按顺序取到 Mathematica,⌘/ 写 `(* *)`)
    ['/p/AppDelegate.m', 'Objective-C'],
    // CMakeLists.txt 保留语言表的 CMake(文件名优先于 .txt)
    ['/p/CMakeLists.txt', 'CMake'],
  ])('文件名 / 模式 / 扩展名优先级:%s → %s', (file, name) => {
    expect(languageDescriptionFor(file)?.name).toBe(name);
  });

  // VSCode plaintext 登记 .txt:按路径认出,不看首行(此前 #!/bin/bash 开头的 notes.txt 成 Shell,⌘/ 把 shebang 改成 !/bin/bash)
  it.each([['#!/bin/bash'], ['<?xml version="1.0"?>']])('.txt 首行 %s → 仍是纯文本', (first) => {
    expect(languageDescriptionFor('/p/notes.txt', first)).toBeNull();
    expect(languageDescriptionFor('/p/requirements.txt', first)).toBeNull();
    // 无扩展名的照旧按首行
    expect(languageDescriptionFor('/p/run', first)).not.toBeNull();
  });
});

describe('懒加载语言包', () => {
  it('打开 .py:加载前纯文本,加载后原地换上 Python 高亮,编辑器不重建', async () => {
    const { view, container } = await mount('a.py', 'def f():\n    return 1\n');
    const dom = view.dom;
    await waitFor(() => expect(languageName(view)).toBe('python'));
    expect(container.querySelector('.cm-editor')).toBe(dom);
    const names: string[] = [];
    ensureSyntaxTree(view.state, view.state.doc.length, 5000)?.iterate({ enter: (n) => void names.push(n.name) });
    expect(names).toContain('FunctionDefinition');
    // 加载过一次后再打开即同步高亮
    cleanup();
    const again = await mount('b.py', 'x = 1\n');
    expect(languageName(again.view)).toBe('python');
  });

  it('加载中文件改名(换语言)→ 旧文件的加载结果不套用到新文件', async () => {
    const go = languageDescriptionFor('a.go')!;
    const pending = deferred<LanguageSupport>();
    vi.spyOn(go, 'load').mockReturnValue(pending.promise);
    const { view, rerender } = await mount('a.go', 'package main\n');
    expect(languageName(view)).toBeUndefined();
    rerender(<Editor fileName="a.rs" value="package main\n" />);
    await waitFor(() => expect(languageName(view)).toBe('rust'));
    // 迟到的「Go」结果(用另一种语言的支持冒充,能看出是否被套用)
    const stale = await languageDescriptionFor('x.py')!.load();
    await act(async () => pending.resolve(stale));
    expect(languageName(view)).toBe('rust');
  });

  it('加载中改名为同步语言(.ts)→ 迟到结果不覆盖', async () => {
    const java = languageDescriptionFor('A.java')!;
    const pending = deferred<LanguageSupport>();
    vi.spyOn(java, 'load').mockReturnValue(pending.promise);
    const { view, rerender } = await mount('A.java', 'class A {}\n');
    rerender(<Editor fileName="A.ts" value="class A {}\n" />);
    await act(async () => {});
    expect(languageName(view)).toBe('typescript');
    const py = await languageDescriptionFor('x.py')!.load();
    await act(async () => pending.resolve(py));
    expect(languageName(view)).toBe('typescript');
  });

  it('加载中卸载 → 迟到结果被丢弃,不报错', async () => {
    const c = languageDescriptionFor('main.c')!;
    const pending = deferred<LanguageSupport>();
    vi.spyOn(c, 'load').mockReturnValue(pending.promise);
    const errors = vi.spyOn(console, 'error');
    const { view, unmount } = await mount('main.c', 'int main(void) { return 0; }\n');
    unmount();
    const py = await languageDescriptionFor('x.py')!.load();
    await act(async () => pending.resolve(py));
    expect(languageName(view)).toBeUndefined();
    expect(errors).not.toHaveBeenCalled();
  });

  it('语言包加载失败 → 保持纯文本,不抛未处理错误', async () => {
    const sql = languageDescriptionFor('q.sql') as LanguageDescription;
    vi.spyOn(sql, 'load').mockRejectedValue(new Error('chunk load failed'));
    const { view } = await mount('q.sql', 'select 1;\n');
    await act(async () => {});
    expect(languageName(view)).toBeUndefined();
  });
});
