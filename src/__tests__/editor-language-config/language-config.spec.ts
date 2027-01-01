// @vitest-environment jsdom
// VSCode 内置语言配置对齐:识别(文件名 / 首行)、注释符、#region 与缩进折叠、YAML 回车缩进、自动闭合(BDD: README.md)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState, type Extension, type Transaction } from '@codemirror/state';
import { ensureSyntaxTree, foldable, indentUnit, language } from '@codemirror/language';
import { toggleBlockComment, toggleComment, insertNewlineAndIndent, undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';
import { markerAndIndentFolding } from '../../panels/Editor/codemirror-language-config';
import { firstLineOf } from '../../panels/Editor/vscode-language-config';
import { MAX_TOKENIZATION_LINE_LENGTH } from '../../panels/Editor/codemirror-long-line';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

afterEach(() => vi.restoreAllMocks());

async function stateFor(file: string, doc: string, selection?: EditorSelection, extra: Extension[] = []): Promise<EditorState> {
  const firstLine = firstLineOf(doc);
  await languageDescriptionFor(file, firstLine)?.load();
  const state = EditorState.create({
    doc,
    selection,
    extensions: [pickLanguage(file, undefined, firstLine), markerAndIndentFolding, indentUnit.of('  '), ...extra],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

function run(state: EditorState, cmd: (t: { state: EditorState; dispatch: (tr: Transaction) => void }) => boolean): string {
  let out = state;
  cmd({ state, dispatch: (tr) => void (out = tr.state) });
  return out.doc.toString();
}

/** 可折叠的行号 → 折叠到的行号。 */
function foldMap(state: EditorState): Record<number, number> {
  const out: Record<number, number> = {};
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const range = foldable(state, line.from, line.to);
    if (range) out[n] = state.doc.lineAt(range.to).number;
  }
  return out;
}

describe('识别:VSCode 内置扩展名 / 文件名', () => {
  it.each([
    ['a.pyi', 'Python'],
    ['SConstruct', 'Python'],
    ['x.cpy', 'Python'],
    ['x.gemspec', 'Ruby'],
    ['/repo/lib/tasks/db.rake', 'Ruby'],
    ['config.ru', 'Ruby'],
    ['A.podspec', 'Ruby'],
    ['Podfile', 'Ruby'],
    ['Vagrantfile', 'Ruby'],
    ['Brewfile', 'Ruby'],
    ['Guardfile', 'Ruby'],
    ['Gemfile', 'Ruby'],
    ['.bash_aliases', 'Shell'],
    ['.envrc', 'Shell'],
    ['config.fish', 'Shell'],
    ['.zshrc', 'Shell'],
    ['APKBUILD', 'Shell'],
    ['Makefile', 'Shell'],
    ['x.mak', 'Shell'],
    ['.gitignore', 'Shell'],
    ['setup.cfg', 'Properties files'],
    ['app.conf', 'Properties files'],
    ['.gitconfig', 'Properties files'],
    ['.gitmodules', 'Properties files'],
    ['.editorconfig', 'Properties files'],
    ['/repo/.git/config', 'Properties files'],
    ['a.ini', 'Properties files'],
    ['.env', 'Properties files'],
    ['.env.local', 'Properties files'],
    ['.flaskenv', 'Properties files'],
    ['nginx.conf', 'Nginx'],
    ['a.csproj', 'XML'],
    ['App.xaml', 'XML'],
    ['Directory.Build.props', 'XML'],
    ['x.targets', 'XML'],
    ['a.fsproj', 'XML'],
    ['Main.storyboard', 'XML'],
    ['a.dtd', 'DTD'],
  ])('%s → %s', (file, name) => {
    expect(languageDescriptionFor(file)?.name).toBe(name);
  });

  it('.bat / .cmd:无对应语言包 → 纯文本,但 ⌘/ 用 @REM', async () => {
    expect(languageDescriptionFor('run.bat')).toBeNull();
    expect(languageDescriptionFor('RUN.CMD')).toBeNull();
    const state = await stateFor('run.bat', 'echo 1\n');
    expect(run(state, toggleComment)).toBe('@REM echo 1\n');
  });

  // 第七十六轮审计 A2:go.mod 的 `.mod` 是 XML 扩展名;按 Go 扩展的文件名认成 go.mod 语言(纯文本),⌘/ 用 `//`
  it('go.mod / go.work / go.sum:文件名优先于 XML 的 .mod → 纯文本,go.mod / go.work 的 ⌘/ 用 //', async () => {
    expect(languageDescriptionFor('go.mod')).toBeNull();
    expect(languageDescriptionFor('/repo/sub/GO.MOD')).toBeNull();
    expect(languageDescriptionFor('go.work')).toBeNull();
    expect(languageDescriptionFor('go.sum')).toBeNull();
    expect(languageDescriptionFor('schema.mod')?.name).toBe('XML'); // 其余 .mod 仍按 VSCode 认成 XML
    expect(run(await stateFor('go.mod', 'module example.com/x\n'), toggleComment)).toBe('// module example.com/x\n');
    expect(run(await stateFor('go.work', 'go 1.22\n'), toggleComment)).toBe('// go 1.22\n');
  });
});

describe('识别:文件名认不出时按首行(VSCode firstLine)', () => {
  it.each([
    ['deploy', '#!/bin/bash\necho 1\n', 'Shell'],
    ['bin/tool', '#!/usr/bin/env python3\nprint(1)\n', 'Python'],
    ['run', '#!/usr/bin/env ruby\n', 'Ruby'],
    ['run', '#!/usr/bin/perl -w\n', 'Perl'],
    ['run', '#!/usr/bin/env pwsh\n', 'PowerShell'],
    ['run', '\uFEFF#!/bin/sh\n', 'Shell'],
    ['feed', '<?xml version="1.0"?>\n<a/>\n', 'XML'],
    ['user-data', '#cloud-config\na: 1\n', 'YAML'],
    ['build', '#!/usr/bin/make -f\nall:\n', 'Shell'],
  ])('%s(首行 %j)→ %s', (file, doc, name) => {
    expect(languageDescriptionFor(file, firstLineOf(doc))?.name).toBe(name);
  });

  it('node / deno 脚本 → 同步内置的 JavaScript / TypeScript', () => {
    const js = EditorState.create({ doc: '', extensions: pickLanguage('serve', undefined, '#!/usr/bin/env node') });
    expect(js.facet(language)?.name).toBe('javascript');
    const ts = EditorState.create({ doc: '', extensions: pickLanguage('serve', undefined, '#!/usr/bin/env -S deno run') });
    expect(ts.facet(language)?.name).toBe('typescript');
  });

  it('文件名能认出时不看首行;首行认不出 / 为空 → 纯文本', () => {
    expect(languageDescriptionFor('a.py', '#!/bin/bash')?.name).toBe('Python');
    expect(languageDescriptionFor('README', 'hello')).toBeNull();
    expect(languageDescriptionFor('README', '')).toBeNull();
    expect(EditorState.create({ extensions: pickLanguage('README', undefined, 'hello') }).facet(language)).toBeNull();
  });

  it('只看前 1000 个字符的第一行', () => {
    expect(firstLineOf('#!/bin/sh\r\nx')).toBe('#!/bin/sh');
    expect(firstLineOf('a'.repeat(5000)).length).toBe(1000);
  });
});

describe('注释符(⌘/ 与 ⇧⌥A)', () => {
  const line = (s: string) => EditorSelection.single(0, s.indexOf('\n'));
  it.each([
    ['tsconfig.json', '"a": 1\n', '// "a": 1\n', '/* "a": 1 */\n'],
    ['a.jsonc', '"a": 1\n', '// "a": 1\n', '/* "a": 1 */\n'],
    ['.env', 'A=1\n', '# A=1\n', null],
    ['a.ini', 'a=1\n', '; a=1\n', null],
    ['a.properties', 'a=1\n', '# a=1\n', null],
    ['setup.cfg', 'a=1\n', '# a=1\n', null],
    ['.gitconfig', 'a=1\n', '# a=1\n', null],
    ['.gitignore', 'dist\n', '# dist\n', null],
    ['app.py', 'x = 1\n', '# x = 1\n', '""" x = 1 """\n'],
    ['a.rb', 'x = 1\n', '# x = 1\n', '=begin x = 1 =end\n'],
    ['a.lua', 'x = 1\n', '-- x = 1\n', '--[[ x = 1 ]]\n'],
  ])('%s', async (file, doc, lineComment, blockComment) => {
    const state = await stateFor(file, doc, line(doc));
    expect(run(state, toggleComment)).toBe(lineComment);
    expect(run(state, toggleBlockComment)).toBe(blockComment ?? doc);
  });
});

describe('折叠:#region 标记(与语法树折叠共存)与无语法树折叠时按缩进', () => {
  it.each([
    // 旧式模式(无语法树折叠):缩进 + 标记
    ['build.sh', 'f() {\n  echo 1\n}\n# region setup\nx=1\n# endregion\n', { 1: 2, 4: 6 }],
    ['build.sh', '##region\nx=1\n##endregion\n', { 1: 3 }],
    ['a.rb', 'def f\n  1\nend\n', { 1: 2 }],
    ['a.lua', 'function f()\n  return 1\nend\n', { 1: 2 }],
    ['a.cs', '#region A\nclass A {\n    int a;\n}\n#endregion\n', { 1: 5, 2: 3 }],
    ['Dockerfile', 'RUN a && \\\n    b\nCMD x\n', { 1: 2 }],
    ['Makefile', 'all:\n\tgo build\nclean:\n', { 1: 2 }],
    // 非 offSide 文件末尾的空行也算进块里(VSCode 同)
    ['a.ini', '[s]\n  a=1\n', { 1: 3 }],
    ['a.ps1', '#region x\n$a = 1\n#endregion\n', { 1: 3 }],
    // 非 offSide:块尾空行算进块里;offSide(CoffeeScript):块止于最后一个更深的行
    ['run.sh', 'if x; then\n  y\n\nfi\n', { 1: 3 }],
    ['a.coffee', 'f = ->\n  1\n\ng = 2\n', { 1: 2 }],
    // 有语法树折叠的语言:语法树折叠照旧,另加标记
    ['app.py', '# region a\nx = 1\n# endregion\ndef f():\n    return 1', { 1: 3, 4: 5 }],
    ['lib.rs', '// region a\nfn f() {\n    x();\n}\n// endregion\n', { 1: 5, 2: 4 }],
    ['main.go', '// #region\nvar a = 1\n// #endregion\n', { 1: 3 }],
    ['m.c', '#pragma region x\nint a;\n#pragma endregion\n', { 1: 3 }],
    ['A.java', '// <editor-fold>\nint a;\n// </editor-fold>\n', { 1: 3 }],
    ['a.css', '/* #region x */\na { b: c }\n/* #endregion */\n', { 1: 3 }],
    ['a.yaml', '# region\na: 1\n# endregion\n', { 1: 3 }],
    ['a.ts', '// #region\nconst a = 1;\n// #endregion\n', { 1: 3 }],
    // 嵌套标记按层配对;配不上的起始标记当普通行
    ['build.sh', '# region a\n# region b\nx\n# endregion\n# endregion\n', { 1: 5, 2: 4 }],
    ['build.sh', '# region a\nx\n', {}],
  ])('%s %j', async (file, doc, expected) => {
    expect(foldMap(await stateFor(file, doc))).toEqual(expected);
  });

  it('有语法树折叠的语言不按缩进折叠(TypeScript 缩进的注释行不产生缩进折叠)', async () => {
    expect(foldMap(await stateFor('a.ts', 'x = 1\n  // c\n'))).toEqual({});
  });

  it.each([
    // 文件末尾的块不连结尾空行一起折(此前折到末行,⌘↓ 把块又展开)
    ['a.py', 'x = 1\ndef f():\n    return 1\n', { 2: 3 }],
    ['a.py', 'class A:\n    def f(self):\n        return 1\n', { 1: 3, 2: 3 }],
    // 块尾同级缩进的注释在块内(此前露在折叠行下)
    ['a.py', 'def f():\n    x = 1\n    # c\n\ny = 2\n', { 1: 3 }],
    ['a.py', 'def f():\n    x = 1\n\n    # c\ny = 2\n', { 1: 4 }],
    ['a.yaml', 'a:\n  b: 1\n  # c\nd: 1\n', { 1: 3 }],
    ['a.yaml', 'x: 1\na:\n  b: 1\n', { 2: 3 }],
  ])('offSide 语言(Python / YAML)按缩进折叠(VSCode 无内置语法折叠,indentRangeProvider):%s %j', async (file, doc, expected) => {
    expect(foldMap(await stateFor(file, doc))).toEqual(expected);
  });

  it('Ruby / Lua 没有 #region 标记(VSCode 的 ruby / lua 语言配置无 folding.markers)', async () => {
    expect(foldMap(await stateFor('a.rb', '# region\nx\n# endregion\n'))).toEqual({});
  });

  it('缩进语法 Sass(.sass)按缩进折叠:`.a` 折到最后一行更深的行,不把下一条规则的 `.c` 并进折叠行(VSCode 无内置 Sass,按缩进)', async () => {
    const doc = '.a\n  color: red\n  .b\n    margin: 0\n.c\n  color: blue\n';
    // 非 offSide:文件末尾空行算进最后一块(同纯文本)
    expect(foldMap(await stateFor('a.sass', doc))).toEqual({ 1: 4, 3: 4, 5: 7 });
  });

  it('SCSS 仍按语法树折叠(花括号块,不按缩进)', async () => {
    expect(foldMap(await stateFor('a.scss', '.a {\n  color: red;\n}\n  .x\n'))).toEqual({ 1: 3 });
  });

  it('纯文本按缩进折叠', async () => {
    expect(foldMap(await stateFor('README', 'a\n  b\nc\n'))).toEqual({ 1: 2 });
  });
});

describe('回车缩进:YAML increaseIndentPattern', () => {
  const atEnd = (doc: string, line: string) => EditorSelection.single(doc.indexOf(line) + line.length);
  it.each([
    ['a:', 'a:\n  '],
    ['a:\n  b:', 'a:\n  b:\n    '],
    ['  -', '  -\n    '],
    ['a: {', 'a: {\n  '],
    ['a: 1', 'a: 1\n'],
    // 缩进只认空格 / tab(行首全角空格是内容);多缩的一级对齐到下一个缩进位(同 bracketEnterIndent)
    ['\u3000a:', '\u3000a:\n  '],
    ['a:\n   b:', 'a:\n   b:\n    '],
  ])('%j 行尾回车', async (doc, expected) => {
    const last = doc.split('\n').at(-1)!;
    const state = await stateFor('config.yaml', doc, atEnd(doc, last));
    expect(run(state, insertNewlineAndIndent)).toBe(expected);
  });
});

// 第 302 轮 B:语言给不出缩进(旧式模式无 indent / Markdown / 纯文本)时回车按括号缩进(VSCode OnEnterSupport 的 brackets 规则)
describe('回车缩进:语言无缩进时按括号(VSCode onEnter brackets)', () => {
  it.each([
    ['a.sh', 'f() {|}', 'f() {\n  \n}'],
    ['b.sh', 'f() {|', 'f() {\n  '],
    ['b.sh', '  f() {|', '  f() {\n    '],
    ['b.sh', 'x=( |', 'x=( \n  '],
    ['g.ps1', 'function f {|}', 'function f {\n  \n}'],
    ['h.pl', 'sub f {|}', 'sub f {\n  \n}'],
    ['c.md', 'x [|] y', 'x [\n  \n] y'],
    ['i.txt', 'a {|}', 'a {\n  \n}'],
    ['i.txt', 'a (|', 'a (\n  '],
    // 注释 / 字符串里的括号不算(VSCode IndentationContextProcessor 去掉 string / comment / regex 记号里的括号)
    ['b.sh', '# {|', '# {\n'],
    ['b.sh', 'echo "{|"', 'echo "{\n"'],
    ['b.sh', 'echo }|', 'echo }\n'],
    // 语言自有缩进的不变
    ['a.js', 'f() {|}', 'f() {\n  \n}'],
    ['a.js', '// {|', '// {\n'],
    ['a.lua', 'function f() {|}', 'function f() {\n    \n}'], // Lua 旧式模式自带缩进(固定 4 格)
    ['config.yaml', 'a: {|', 'a: {\n  '],
    // 第 303 轮 A1:Markdown(frontmatter 包装)在文档末尾与文档中间一致(外层 Document 不给缩进)
    ['c.md', 'para (|', 'para (\n  '],
    ['c.md', 'para (|\n', 'para (\n  \n'],
    ['c.md', '  para|', '  para\n  '],
    // frontmatter 里的 YAML 缩进不受影响
    ['c.md', '---\na:\n  b: 1|\n---\n', '---\na:\n  b: 1\n  \n---\n'],
    ['c.md', '---\na: {|}\n---\n', '---\na: {\n  \n}\n---\n'],
  ])('%s %j', async (file, marked, expected) => {
    const at = marked.indexOf('|');
    const doc = marked.slice(0, at) + marked.slice(at + 1);
    const state = await stateFor(file, doc, EditorSelection.single(at), [codeEditorBasicSetup]);
    expect(run(state, insertNewlineAndIndent)).toBe(expected);
  });

  // 第 303 轮 A1:超长行保护模式不挂解析器,认不出注释 / 字符串 → 不按括号缩进,沿用本行缩进(同未加括号规则前);
  // 纯文本(本就没有语言)照常按括号
  it.each([
    ['long.js', '// f(|', '// f(\n'],
    ['long.js', 'x = "f(|', 'x = "f(\n'],
    ['long.js', '  f(|', '  f(\n  '],
    ['long.py', '# f(|', '# f(\n'],
    ['long.json', '"a(|', '"a(\n'],
    ['long.sh', '# {|', '# {\n'],
    ['long.txt', 'a (|', 'a (\n  '],
  ])('超长行保护模式 %s %j', async (file, marked, expected) => {
    const at = marked.indexOf('|');
    const tail = '\n' + 'a'.repeat(MAX_TOKENIZATION_LINE_LENGTH);
    const doc = marked.slice(0, at) + marked.slice(at + 1) + tail;
    await languageDescriptionFor(file, firstLineOf(doc))?.load();
    const state = EditorState.create({
      doc,
      selection: EditorSelection.single(at),
      extensions: [pickLanguage(file, undefined, firstLineOf(doc), true), indentUnit.of('  '), codeEditorBasicSetup],
    });
    expect(run(state, insertNewlineAndIndent)).toBe(expected + tail);
  });
});

// 第 334 轮 B:行首键入右括号只靠语言包 indentOnInput(多只认 `}`),`)` / `]` 与 Shell `}` 不回缩
describe('键入右括号回缩:对齐到匹配左括号所在行的缩进(VSCode electric character)', () => {
  /** `|` 标光标(可多个);键入 ch(走输入处理器,同真实键入)后的文档。 */
  async function typeAt(file: string, marked: string, ch: string, marker = '|'): Promise<{ doc: string; view: EditorView }> {
    const parts = marked.split(marker);
    const doc = parts.join('');
    const cursors: number[] = [];
    for (let i = 0, at = 0; i < parts.length - 1; i++) cursors.push((at += parts[i]!.length));
    const state = await stateFor(file, doc, EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))), [
      codeEditorBasicSetup,
      EditorState.allowMultipleSelections.of(true),
    ]);
    const view = new EditorView({ state, parent: document.body });
    const { from, to } = view.state.selection.main;
    const typed = () => view.state.update(view.state.replaceSelection(ch), { userEvent: 'input.type' });
    if (!view.state.facet(EditorView.inputHandler).some((h) => h(view, from, to, ch, typed))) view.dispatch(typed());
    return { doc: view.state.doc.toString(), view };
  }

  it.each([
    ['a.js', 'foo(\n  a,\n  b\n  |', ')', 'foo(\n  a,\n  b\n)'],
    ['a.js', 'x = [\n  1,\n  |', ']', 'x = [\n  1,\n]'],
    ['a.js', '  foo(\n    a\n      |', ')', '  foo(\n    a\n  )'],
    ['a.ts', 'foo(\n  a\n  |', ')', 'foo(\n  a\n)'],
    ['a.c', 'f(\n  a\n  |', ')', 'f(\n  a\n)'],
    ['main.go', 'f(\n  a\n  |', ')', 'f(\n  a\n)'],
    ['lib.rs', 'let v = vec![\n  1,\n  |', ']', 'let v = vec![\n  1,\n]'],
    ['a.rb', 'x = [\n  1,\n  |', ']', 'x = [\n  1,\n]'],
    ['a.sh', 'f() {\n  echo hi\n  |', '}', 'f() {\n  echo hi\n}'],
    // 右括号后还有文字:照样回缩,后面的文字不动
    ['a.js', 'foo(\n  a\n  |;', ')', 'foo(\n  a\n);'],
    // 语言包 indentOnInput 认得的照旧(JS / Java / CSS 的 `}`)
    ['a.java', 'class A {\n  void f() {}\n  |', '}', 'class A {\n  void f() {}\n}'],
    ['a.css', 'a {\n  color: red;\n  |', '}', 'a {\n  color: red;\n}'],
    ['a.js', 'if (x) {\n  y();\n  |', '}', 'if (x) {\n  y();\n}'],
    // 不回缩:括号前有文字、左括号在同一行、配不上、注释 / 字符串里、纯文本(无语言)、多光标
    ['a.js', 'foo(\n  a |', ')', 'foo(\n  a )'],
    ['a.js', '  |', ')', '  )'],
    ['a.js', '/* (\n  |', ')', '/* (\n  )'],
    ['a.js', 'x = `(\n  |', ')', 'x = `(\n  )'],
    ['a.txt', 'a (\n  b\n  |', ')', 'a (\n  b\n  )'],
    ['a.js', 'foo(\n  a\n  |\nbar(\n  b\n  |', ')', 'foo(\n  a\n  )\nbar(\n  b\n  )'],
    // 第 335 轮 A1:YAML 普通 / 块标量是字符串(VSCode string.unquoted.*),值里的括号不回缩(回缩可能让 YAML 解析失败)
    [
      'pipe.yaml',
      'steps:\n  - script: echo hi\n    condition: and(\n        succeeded(),\n        eq(1, 1)\n        |',
      ')',
      'steps:\n  - script: echo hi\n    condition: and(\n        succeeded(),\n        eq(1, 1)\n        )',
    ],
    ['a.yaml', 'key: >\n  f(\n    a\n    |', ')', 'key: >\n  f(\n    a\n    )'],
    // YAML 流式集合的括号照常回缩
    ['a.yaml', 'a: [\n  1,\n    |', ']', 'a: [\n  1,\n]'],
    // 第 335 轮 A1:只认语言 VSCode brackets 里的右括号(html / xml 无 `[]`)
    ['a.html', '<p>\n  see [\n      |', ']', '<p>\n  see [\n      ]'],
    ['a.xml', '<p>\n  see [\n      |', ']', '<p>\n  see [\n      ]'],
    ['a.html', '<p>\n  see (\n      |', ')', '<p>\n  see (\n  )'],
    // html 里嵌入的 JS 按 JS 的 brackets
    ['a.html', '<script>\nx = [\n  1,\n    |', ']', '<script>\nx = [\n  1,\n]'],
  ])('%s %j 键入 %s', async (file, marked, ch, expected) => {
    const { doc, view } = await typeAt(file, marked, ch);
    expect(doc).toBe(expected);
    view.destroy();
  });

  it('YAML 字面块标量(run: |)里键入 ) 不回缩', async () => {
    const { doc, view } = await typeAt('a.yaml', 'run: |\n  f(\n    a\n    ^', ')', '^');
    expect(doc).toBe('run: |\n  f(\n    a\n    )');
    view.destroy();
  });

  it('键入与回缩是同一步编辑:撤销一次回到键入前', async () => {
    const { doc, view } = await typeAt('a.js', 'foo(\n  a\n  |', ')');
    expect(doc).toBe('foo(\n  a\n)');
    undo(view);
    expect(view.state.doc.toString()).toBe('foo(\n  a\n  ');
    view.destroy();
  });
});

describe("自动闭合:VSCode autoClosingPairs 没有单引号的语言不补 `'`", () => {
  it.each([
    ['lib.rs', "'", false],
    ['lib.rs', '"', true],
    ['lib.rs', '(', true],
    ['a.fs', "'", false],
    ['a.properties', "'", false],
    ['app.py', "'", true],
    ['run.sh', "'", true],
  ])('%s 输入 %s → 自动闭合 %s', async (file, ch, closes) => {
    const view = new EditorView({ state: await stateFor(file, '', undefined, [codeEditorBasicSetup]), parent: document.body });
    const typed = () => view.state.update({ changes: { from: 0, insert: ch }, selection: { anchor: 1 }, userEvent: 'input.type' });
    if (!view.state.facet(EditorView.inputHandler).some((h) => h(view, 0, 0, ch, typed))) view.dispatch(typed());
    expect(view.state.doc.length === 2).toBe(closes);
    view.destroy();
  });
});
