// @vitest-environment jsdom
// BDD: editor-auto-closing / 退格只成对删自动补上的括号、有选区时按语言包裹、光标后字符决定是否自动闭合(对齐 VSCode)。
// 跑在 vitest 的 codemirror-patched project(@codemirror/* inline,经构建期补丁 scripts/vite-codemirror-close-brackets.ts)。
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { basicSetup } from 'codemirror';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { markdownCodeBlockTheme } from '../../panels/Editor/code-editor-theme';
import { languageDescriptionFor, loadedLanguage, pickLanguage } from '../../panels/Editor/CodeEditor';
import { patchCloseBracketsState } from '../../../scripts/vite-codemirror-close-brackets';

let view: EditorView | null = null;
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList; // jsdom 无此方法(CodeMirror 测量要用)
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
});

async function languageFor(file: string): Promise<Extension> {
  const desc = languageDescriptionFor(file);
  return desc ? loadedLanguage(file, await desc.load()) : pickLanguage(file);
}

/** `|` 标光标、`[` `]` 之外用 `«` `»` 标选区(可多个)。 */
async function open(file: string, marked: string): Promise<EditorView> {
  const ranges: { anchor: number; head: number }[] = [];
  let doc = '';
  let start = -1;
  for (const ch of marked) {
    if (ch === '|') ranges.push({ anchor: doc.length, head: doc.length });
    else if (ch === '«') start = doc.length;
    else if (ch === '»') ranges.push({ anchor: start, head: doc.length });
    else doc += ch;
  }
  view?.destroy();
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(ranges.map((r) => EditorSelection.range(r.anchor, r.head))),
      extensions: [codeEditorBasicSetup, await languageFor(file), EditorState.allowMultipleSelections.of(true)],
    }),
    parent: document.body,
  });
  return view;
}

/** 键入(走输入处理器,同真实键入)。 */
function type(v: EditorView, text: string): void {
  for (const ch of text) {
    const { from, to } = v.state.selection.main;
    const typed = () => v.state.update(v.state.replaceSelection(ch), { userEvent: 'input.type' });
    if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, ch, typed))) v.dispatch(typed());
  }
}

/** 按键走编辑器键表(同真实按键)。 */
function press(v: EditorView, key: string, init: KeyboardEventInit = {}): void {
  runScopeHandlers(v, new KeyboardEvent('keydown', { key, ...init }), 'editor');
}

/** mac 上生效的那条绑定(jsdom 不是 mac,按键表优先级取第一条 mac 键名相符的)。 */
function macBinding(v: EditorView, name: string): ((v: EditorView) => boolean) | undefined {
  return v.state
    .facet(keymap)
    .flat()
    .find((b) => (b.mac ?? b.key) === name)?.run;
}

/** 文档 + 选区标记(光标 `|`,选区 `«…»`)。 */
function show(v: EditorView): string {
  let out = v.state.doc.toString();
  for (const r of [...v.state.selection.ranges].sort((a, b) => b.from - a.from)) {
    out = r.empty ? `${out.slice(0, r.head)}|${out.slice(r.head)}` : `${out.slice(0, r.from)}«${out.slice(r.from, r.to)}»${out.slice(r.to)}`;
  }
  return out;
}

describe('退格:只成对删除自动补上的括号 / 引号(VSCode editor.autoClosingDelete: auto)', () => {
  it('文件里本来就有的成对括号 / 引号:只删左边那个', async () => {
    for (const [file, doc, want] of [
      ['a.js', 'foo(|)', 'foo|)'],
      ['a.js', 'x = "|"', 'x = |"'],
      ['a.md', 'see [|](x)', 'see |](x)'],
      ['a.py', 'f(|)', 'f|)'],
    ] as const) {
      const v = await open(file, doc);
      press(v, 'Backspace');
      expect(show(v), `${file} ${doc}`).toBe(want);
    }
  });

  it('刚自动补上的:成对删除', async () => {
    const v = await open('a.js', 'foo|');
    type(v, '(');
    expect(show(v)).toBe('foo(|)');
    press(v, 'Backspace');
    expect(show(v)).toBe('foo|');
    type(v, '"');
    press(v, 'Backspace');
    expect(show(v)).toBe('foo|');
  });

  it('多光标:都是自动补上的 → 各自成对删;有一处不是 → 都只删左边(VSCode 全部满足才成对删)', async () => {
    const v = await open('a.js', 'a|\nb|');
    type(v, '(');
    press(v, 'Backspace');
    expect(show(v)).toBe('a|\nb|');
    const w = await open('a.js', 'a|\nb()');
    type(w, '(');
    w.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(2), EditorSelection.cursor(6)]) });
    expect(show(w)).toBe('a(|)\nb(|)');
    press(w, 'Backspace');
    expect(show(w)).toBe('a|)\nb|)');
  });

  it('光标离开所在行再回来:不再成对删(VSCode 光标离开自动闭合的范围即失效)', async () => {
    const v = await open('a.js', 'foo|\nbar');
    type(v, '(');
    v.dispatch({ selection: { anchor: v.state.doc.length } });
    v.dispatch({ selection: { anchor: 4 } });
    press(v, 'Backspace');
    expect(show(v)).toBe('foo|)\nbar');
  });
});

// VSCode deleteLeft:primary ⌫,secondary ⇧⌫,mac 另有 ⌃H / ⌃⌫(coreCommands.ts),四键同一命令;第 333 轮审计 B 组:此前都得 `)`
describe('⇧⌫ / mac ⌃H / ⌃⌫ 同 ⌫(VSCode deleteLeft)', () => {
  const shiftBackspace = (v: EditorView): void => press(v, 'Backspace', { shiftKey: true });
  const macKey = (name: string) => (v: EditorView) => {
    const run = macBinding(v, name);
    expect(run, name).toBeDefined();
    run!(v);
  };

  it('刚自动补上的 `(|)` / `"|"`:成对删除;文件里本来就有的只删左边;无括号删左边一个字符', async () => {
    for (const [label, hit] of [
      ['⇧⌫', shiftBackspace],
      ['⌃H', macKey('Ctrl-h')],
      ['⌃⌫', macKey('Ctrl-Backspace')],
    ] as const) {
      const v = await open('a.js', 'foo|');
      type(v, '(');
      expect(show(v)).toBe('foo(|)');
      hit(v);
      expect(show(v), label).toBe('foo|');
      type(v, '"');
      hit(v);
      expect(show(v), label).toBe('foo|');
      const w = await open('a.js', 'foo(|)');
      hit(w);
      expect(show(w), label).toBe('foo|)');
      hit(w);
      expect(show(w), label).toBe('fo|)');
    }
  });

  it('Markdown 代码块(Crepe 的 basicSetup + markdownCodeBlockTheme)同样成对删除', () => {
    for (const hit of [shiftBackspace, macKey('Ctrl-h'), macKey('Ctrl-Backspace')]) {
      view?.destroy();
      view = new EditorView({
        state: EditorState.create({ doc: 'foo', selection: { anchor: 3 }, extensions: [basicSetup, markdownCodeBlockTheme, javascript()] }),
        parent: document.body,
      });
      type(view, '(');
      expect(show(view)).toBe('foo(|)');
      hit(view);
      expect(show(view)).toBe('foo|');
    }
  });
});

describe('有选区时包裹(VSCode editor.autoSurround: languageDefined,按语言 surroundingPairs)', () => {
  it('Markdown:* _ ` ~ $ " \' < ( 都包裹,选区留在原文字上', async () => {
    for (const ch of ['*', '_', '`', '~', '$', '"', "'"]) {
      const v = await open('a.md', 'make «bold» now');
      type(v, ch);
      expect(show(v), ch).toBe(`make ${ch}«bold»${ch} now`);
    }
    const v = await open('a.md', 'make «bold» now');
    type(v, '<');
    expect(show(v)).toBe('make <«bold»> now');
    type(v, '(');
    expect(show(v)).toBe('make <(«bold»)> now');
  });

  it('JS / TS:< 也包裹;` 照旧', async () => {
    for (const file of ['a.js', 'a.ts']) {
      const v = await open(file, '«abc»');
      type(v, '<');
      expect(show(v), file).toBe('<«abc»>');
      type(v, '`');
      expect(show(v), file).toBe('<`«abc»`>');
    }
  });

  it('多光标各自包裹,一步撤销', async () => {
    const v = await open('a.md', '«a» «b»');
    type(v, '*');
    expect(show(v)).toBe('*«a»* *«b»*');
    undo(v);
    expect(v.state.doc.toString()).toBe('a b');
  });

  // VSCode surroundSelectionCommand.computeCursorState 固定返回正向选区(起点在左)
  it('反向选区(从右往左选)包裹后归正:anchor 在左、head 在右', async () => {
    const v = await open('a.ts', '|x = abc;');
    v.dispatch({ selection: EditorSelection.range(7, 4) });
    type(v, '(');
    expect(v.state.doc.toString()).toBe('x = (abc);');
    const { anchor, head } = v.state.selection.main;
    expect([anchor, head]).toEqual([5, 8]);
  });

  it('不包裹:选区全是空白、在单个引号上输入引号、字符不在该语言表里 → 替换选区', async () => {
    let v = await open('a.js', 'a«  »b');
    type(v, '(');
    expect(show(v)).toBe('a(|b');
    v = await open('a.js', 'x = «"»');
    type(v, "'");
    expect(show(v)).toBe("x = '|");
    // Rust 的 surroundingPairs 没有单引号(closeBrackets 也没有)
    v = await open('a.rs', '«abc»');
    type(v, "'");
    expect(show(v)).toBe("'|");
    // 纯文本:VSCode plaintext 的 surroundingPairs 有引号
    v = await open('a.txt', '«abc»');
    type(v, '"');
    expect(show(v)).toBe('"«abc»"');
  });

  // 边界审计第 100 轮:引号的自动闭合按 VSCode 的 notIn 与 autoCloseBefore(此前只看「光标后不是单词字符」)
  it.each([
    // 字符串里不闭合引号
    ['a.js', 'x = "I said |"', "'", `x = "I said '|"`],
    ['a.js', "x = 'a |'", '"', `x = 'a "|'`],
    ['a.js', 'x = `a |`', "'", "x = `a '|`"],
    ['a.py', 'x = "a |"', "'", `x = "a '|"`],
    // 模板字符串的 ${} 里是代码:照常闭合
    ['a.js', 'x = `a ${|}`', '"', 'x = `a ${"|"}`'],
    // 注释里不闭合 ' 与反引号;" 照常
    ['a.js', '// don |', "'", "// don '|"],
    ['a.js', '/* a | */', '`', '/* a `| */'],
    ['a.js', '// say |', '"', '// say "|"'],
    // 光标后须是 autoCloseBefore 里的字符 / 空白 / 行尾
    ['a.js', 'f(|(x))', '"', 'f("|(x))'],
    ['a.js', 'x = |[1]', "'", "x = '|[1]"],
    ['a.js', 'f(|)', '"', 'f("|")'],
    ['a.js', 'x = | + 1', '"', 'x = "|" + 1'],
    // 已闭合的字符串 / 块注释之后不算在里面
    ['a.js', 'x = "a" + |', "'", `x = "a" + '|'`],
    ['a.js', '/* a */ |', "'", "/* a */ '|'"],
    // 第 103 轮复审:行注释 / 没写完的字符串后面还有别的行(此前只在文档末尾生效)
    ['a.js', '// use |\nfoo()', "'", "// use '|\nfoo()"],
    ['a.js', 'foo() // use |\nbar()', '`', 'foo() // use `|\nbar()'],
    ['a.py', '# use |\nx = 1', "'", "# use '|\nx = 1"],
    ['a.py', 'x = "abc |\ny = 1', "'", `x = "abc '|\ny = 1`],
    // 第 103 轮复审:notIn 按语言的表 —— 这些语言 / 引号在注释(或字符串)里照常闭合
    ['a.html', '<!-- a | b -->', "'", "<!-- a '|' b -->"],
    ['a.yaml', '# a |', "'", "# a '|'"],
    ['a.sh', '# a |', "'", "# a '|'"],
    ['a.java', '// a |', "'", "// a '|'"],
    ['a.go', '// a |', '`', '// a `|`'],
    ['a.py', '# tick |', '`', '# tick `|`'],
    // css 的 " notIn 含注释
    ['a.css', '/* a | b */', '"', '/* a "| b */'],
    // Python f-string 的 {} 里是代码
    ['a.py', 'x = f"a {|} b"', "'", `x = f"a {'|'} b"`],
    ['a.py', 'x = f"a {{|}} b"', "'", `x = f"a {{'|}} b"`],
    // 没写 autoCloseBefore 的语言:引号用不含引号的默认集合
    ['a.py', 'x = |"a"', "'", `x = '|"a"`],
    // 第 104 轮复审:Ruby 插值 #{} 里是代码(流式语法的字符串 token 正好结束在 #{ 之后)
    ['a.rb', 'x = "a #{|} b"', "'", `x = "a #{'|'} b"`],
    // 第 105 轮复审:字符串 / 注释中间,光标前已有同一个引号(连打两个)→ 仍按普通输入,不变成三个
    ['a.js', `q = "where a = '| and b"`, "'", `q = "where a = ''| and b"`],
    ['a.js', "// empty '| here", "'", "// empty ''| here"],
    ['a.py', "# empty '| here", "'", "# empty ''| here"],
    // 不插值的字符串(Ruby 单引号)与别的语言字符串里的 #{ 只是文本
    ['a.rb', `x = '#{ | b'`, '"', `x = '#{ "| b'`],
    ['a.sh', `echo "#{ | b"`, "'", `echo "#{ '| b"`],
    // 第 106 轮复审:Ruby 第二个空插值、%Q( 里的插值是代码;%q( 不插值
    ['a.rb', 'x = "#{a} #{|}"', "'", `x = "#{a} #{'|'}"`],
    ['a.rb', 'x = %Q(a #{|} b)', "'", `x = %Q(a #{'|'} b)`],
    ['a.rb', 'x = %q(a #{ | b)', '"', 'x = %q(a #{ "| b)'],
    // shell:以 $(…) 结尾的双引号串之后
    ['a.sh', 'echo "$(ls)"| b', "'", `echo "$(ls)"'| b`],
    // 语言表里的 Dart / R / Swift / Groovy / Objective-C 也挂上各自的表(此前没映射到 VSCode 语言 id)
    ['a.dart', '// a | b', "'", "// a '| b"],
    ['a.r', '# a | b', "'", "# a '| b"],
    ['a.swift', 'let a = "b | c"', "'", `let a = "b '| c"`],
    ['a.groovy', 'def a = "b | c"', "'", `def a = "b '| c"`],
    // 第 107 轮复审:Swift 的空插值 \\(…) 里是代码;Ruby 多行的双引号串 / heredoc 续行里的 #{} 也是
    ['a.swift', 'let a = "b \\(|)"', "'", `let a = "b \\('|')"`],
    // 第 108 轮复审:不回溯上一行 —— 上一行以另一条已闭合的串结尾时,行首的新串照常按它自己判断
    ['a.rb', `case x\nwhen 'a'\n  "b #{|}"\nend`, "'", `case x\nwhen 'a'\n  "b #{'|'}"\nend`],
    ['a.rb', `# see <<~'EOS'\ny = "b #{|}"`, "'", `# see <<~'EOS'\ny = "b #{'|'}"`],
    // 转义的不是插值;Swift raw 串不插值
    ['a.rb', 'x = "\\#{ | b"', "'", `x = "\\#{ '| b"`],
    ['a.swift', 'let a = "\\\\( | b"', "'", `let a = "\\\\( '| b"`],
    ['a.swift', 'let a = #"raw \\(|)"#', "'", `let a = #"raw \\('|)"#`],
    // 第 109 轮复审:插值里的 raw 串之后(token 从 raw 串收尾的 # 之后重新开始)仍是普通串的插值
    ['a.swift', 'let a = "\\(a + #"b"#) \\(|)"', "'", `let a = "\\(a + #"b"#) \\('|')"`],
    ['a.rb', 'x = "a\n  b #{|}"', "'", `x = "a\n  b #{'|'}"`],
    ['a.rb', 'x = <<~EOS\n  a #{|} b\nEOS', "'", `x = <<~EOS\n  a #{'|'} b\nEOS`],
    // f-string 格式说明里的引号是填充字符
    ['a.py', `x = f"{x:'<10} | b"`, "'", `x = f"{x:'<10} '| b"`],
    // Julia 块注释之后
    ['a.jl', 'x = 1 #= a =#| + y', '"', 'x = 1 #= a =#"| + y'],
    // shell:`"$a"` 结尾的引号是单独的 token
    ['a.sh', 'echo "$a"| b', "'", `echo "$a"'| b`],
    // f-string 替换段里的字符串带花括号:后面的字面量部分仍是字符串
    ['a.py', `x = f"a {d['{']} | b"`, "'", `x = f"a {d['{']} '| b"`],
    // 紧贴已闭合的字符串 / 块注释之后:光标前一个字符属于它 → 不闭合(VSCode shouldAutoClose 先看前一个字符的 token)
    ['a.js', 'f("a"|)', "'", `f("a"'|)`],
    ['a.js', 'x = /* a */|', "'", "x = /* a */'|"],
    // 光标前正是同一个引号(三引号的第 3 个)交给 closeBrackets
    ['a.py', 'x = ""|', '"', 'x = """|"""'],
    // XML / JSX 属性值是字符串
    ['a.xml', '<a b="c | d"/>', "'", `<a b="c '| d"/>`],
    ['a.jsx', 'const a = <p className="a | b" />', "'", `const a = <p className="a '| b" />`],
    // html / yaml:引号无 notIn,但光标后是引号时不闭合(引号的默认 autoCloseBefore 不含引号)
    ['a.html', '<a class="a |">', "'", `<a class="a '|">`],
    ['a.yaml', 'a: "b |"', "'", `a: "b '|"`],
  ])('%s:%j 键入 %j → %j', async (file, doc, ch, want) => {
    const v = await open(file, doc);
    type(v, ch);
    expect(show(v)).toBe(want);
  });

  // 边界审计第 100 轮:VSCode python 的 autoClosingPairs 有反引号(语言包的表没有);三引号 / 字符串前缀照旧
  it('Python:反引号自动闭合;三引号与 f 前缀照旧', async () => {
    let v = await open('a.py', 'x = |');
    type(v, '`');
    expect(show(v)).toBe('x = `|`');
    v = await open('a.py', 'x = f|');
    type(v, '"');
    expect(show(v)).toBe('x = f"|"');
    v = await open('a.py', 'x = ""|');
    type(v, '"');
    expect(show(v)).toBe('x = """|"""');
  });

  it('多光标有的有选区、有的为空:既不包裹也不自动闭合,按普通输入(VSCode)', async () => {
    for (const [file, ch] of [
      ['q.js', '('],
      ['q.js', '['],
      ['q.js', '"'],
      ['q.md', '['],
      ['q.md', '('],
    ] as const) {
      const v = await open(file, '«abc» x|');
      type(v, ch);
      expect(show(v), `${file} ${ch}`).toBe(`${ch}| x${ch}|`);
    }
    // 没登记为自动补上:退格不成对删文件里本来的右括号;一步撤销
    const v = await open('q.js', '«ab» |)');
    type(v, '(');
    expect(show(v)).toBe('(| (|)');
    press(v, 'Backspace');
    expect(show(v)).toBe('| |)');
    const w = await open('q.js', '«ab» |)');
    type(w, '(');
    undo(w);
    expect(w.state.doc.toString()).toBe('ab )');
  });
});

describe('Markdown 自动闭合表(markdown-basics autoClosingPairs:{} [] () <>)', () => {
  it('" \' 不自动闭合;< 自动闭合', async () => {
    let v = await open('a.md', 'say |');
    type(v, '"hi');
    expect(show(v)).toBe('say "hi|');
    v = await open('a.md', 'say |');
    type(v, "'hi");
    expect(show(v)).toBe("say 'hi|");
    v = await open('a.md', 'x |');
    type(v, '<');
    expect(show(v)).toBe('x <|>');
  });
});

// VSCode isAutoClosingOvertype:「Do not over-type quotes after a backslash」—— 转义的引号是字符串内容,不该吃掉自动补上的右引号
describe('反斜杠后键入引号:不越过自动补上的右引号', () => {
  it.each([
    ['a.ts', "const s = |", "'it\\'s", "const s = 'it\\'s|'"],
    ['a.py', 'x = |', '"a\\"b', 'x = "a\\"b|"'],
    ['a.json', '|', '"a\\"', '"a\\"|"'],
  ])('%s:%s 键入 %s → %s', async (file, doc, typed, want) => {
    const v = await open(file, doc);
    type(v, typed);
    expect(show(v)).toBe(want);
  });

  it('括号照旧越过(`(a\\)`);不带反斜杠的引号照旧越过', async () => {
    const v = await open('a.ts', 'x = |');
    type(v, '(a\\)');
    expect(show(v)).toBe('x = (a\\)|');
    const w = await open('a.ts', 'x = |');
    type(w, "'a'");
    expect(show(w)).toBe("x = 'a'|");
  });
});

// 上游 closeBrackets 键入引号越过自动补上的三引号时一次越过整组:手敲收尾的三个引号 → 第一个越过三个、后两个各插一个(共 5 个)。
// VSCode autoClosingOvertype 每次越过一个(_runAutoClosingOvertype 替换 column..column+1)。
describe('Python 三引号:手敲收尾的三个引号逐个越过自动补上的那组', () => {
  it.each([
    ['"""a"""', 'x = """a"""|'],
    ["'''a'''", "x = '''a'''|"],
    ['"""a"', 'x = """a"|""'],
    ['""""""', 'x = """"""|'],
  ])('键入 %s → %s', async (typed, want) => {
    const v = await open('a.py', 'x = |');
    type(v, typed);
    expect(show(v)).toBe(want);
  });

  it('普通引号照旧越过一个', async () => {
    const v = await open('a.py', 'x = |');
    type(v, '"a"');
    expect(show(v)).toBe('x = "a"|');
    const w = await open('a.ts', 'x = |');
    type(w, '"a"');
    expect(show(w)).toBe('x = "a"|');
  });

  // 越过不新增「成对删除」的对象:收尾越过一部分后退格只删刚越过的那一个(此前把后面一个也删了,再键完多出一个引号)
  it('收尾越过一个 / 两个后退格:只删光标前那一个;接着键完仍是三个', async () => {
    const v = await open('a.py', 'x = |');
    type(v, '"""a"');
    press(v, 'Backspace');
    expect(show(v)).toBe('x = """a|""');
    type(v, 'b"""');
    expect(show(v)).toBe('x = """ab"""|');
    const w = await open('a.py', 'x = |');
    type(w, '"""a""');
    press(w, 'Backspace');
    expect(show(w)).toBe('x = """a"|"');
    // 再退一格:删的仍只是手敲越过的那个(此前两侧各剩一个时又成对删,收尾引号一个不剩)
    press(w, 'Backspace');
    expect(show(w)).toBe('x = """a|"');
    type(w, '""');
    expect(show(w)).toBe('x = """a""|');
    // 刚补出的空三引号照旧成对删
    const e = await open('a.py', 'x = |');
    type(e, '"""');
    press(e, 'Backspace');
    expect(show(e)).toBe('x = ""|""');
  });

  it('光标后是用户原有的引号:不当作自动补上的(不吞键入、退格不删它)', async () => {
    const v = await open('a.py', 'x = |"abc"');
    type(v, '""');
    expect(show(v)).toBe('x = ""|"abc"');
    press(v, 'Backspace');
    expect(show(v)).toBe('x = "|"abc"');
    const w = await open('a.py', 'x = |"abc"');
    type(w, '"""');
    expect(show(w)).toBe('x = """|"abc"');
  });

  // 紧贴已有字符串前键入引号只得一个(VSCode:引号不在 autoCloseBefore 里,不闭合;边界审计第 336 轮,此前补成一对 x = "|""abc"),
  // 退格删掉它回到原文
  it.each([
    ['a.js', 'x = |"abc"', 'x = "|"abc"'],
    ['a.py', 'x = "abc" |"def"', 'x = "abc" "|"def"'],
    ['a.json', '{"a": |"b"}', '{"a": "|"b"}'],
  ])('%s 紧贴已有字符串前键入引号只得一个,退格回到原文:%s', async (file, doc, typed) => {
    const v = await open(file, doc);
    type(v, '"');
    expect(show(v)).toBe(typed);
    press(v, 'Backspace');
    expect(show(v)).toBe(doc);
  });
});

// VSCode getAutoClosingPair:「单词字符后不闭合」只针对 ' 和 " —— 反引号紧跟单词(标签模板)照样闭合。
describe('JS / TS 单词后键入反引号(标签模板 html`…`)也自动闭合;单 / 双引号在单词后照旧不闭合', () => {
  it.each(['a.ts', 'a.js', 'a.tsx'])('%s', async (file) => {
    let v = await open(file, 'const s = html|');
    type(v, '`');
    expect(show(v)).toBe('const s = html`|`');
    v = await open(file, 'const s = String.raw|;');
    type(v, '`');
    expect(show(v)).toBe('const s = String.raw`|`;');
    v = await open(file, 'const s = |');
    type(v, '`a`');
    expect(show(v)).toBe('const s = `a`|');
    v = await open(file, 'const s = it|');
    type(v, "'");
    expect(show(v)).toBe("const s = it'|");
    v = await open(file, 'const s = it|');
    type(v, '"');
    expect(show(v)).toBe('const s = it"|');
    // 光标后是单词字符照旧不闭合
    v = await open(file, 'const s = html|x');
    type(v, '`');
    expect(show(v)).toBe('const s = html`|x');
  });

  // VSCode JS / TS 反引号 notIn string、comment:给注释 / 字符串里的单词补右反引号不该多出一个
  it.each([
    ['a.js', '// use foo| to', '// use foo`| to'],
    ['a.js', 'x = "use foo| to"', 'x = "use foo`| to"'],
    ['a.ts', '/** use foo| to */', '/** use foo`| to */'],
    ['a.go', '// use foo| to', '// use foo`| to'],
    // 字符串里转义序列之后(语法节点是 String 的子节点 Escape)、JSX 属性值(JSXAttributeValue)
    ['a.js', 'x = "a\\n|"', 'x = "a\\n`|"'],
    ['a.jsx', 'x = <a title="foo|">b</a>', 'x = <a title="foo`|">b</a>'],
    // Vue 绑定属性的值是表达式:照常闭合
    ['a.vue', '<template><a :b="foo|"></a></template>', '<template><a :b="foo`|`"></a></template>'],
    // 模板插值里是代码:照常闭合
    ['a.js', 'x = `a ${html|} b`', 'x = `a ${html`|`} b`'],
  ])('%s 注释 / 字符串里单词后键入反引号不闭合:%s', async (file, doc, want) => {
    const v = await open(file, doc);
    type(v, '`');
    expect(show(v)).toBe(want);
  });
});

// VSCode languageConfigurationRegistry 给 plaintext 登记 brackets () [] {}(autoClosingPairs 没写 = brackets)、
// surroundingPairs {} [] () <> "" '' ``:写文章时引号 / 撇号(it's)不该被补成一对;未知扩展名 / 无扩展名也是 plaintext。
describe('纯文本(.txt / 未知扩展名 / 无扩展名):只自动闭合括号,引号不闭合;包裹表另有 < 与反引号', () => {
  it('含超长行(不挂语法解析)的未知扩展名文件同样用 plaintext 配置', () => {
    view = new EditorView({
      state: EditorState.create({ doc: '', extensions: [codeEditorBasicSetup, pickLanguage('a.xyz', undefined, '', true)] }),
      parent: document.body,
    });
    type(view, '"');
    expect(show(view)).toBe('"|');
    type(view, '(');
    expect(show(view)).toBe('"(|)');
  });

  it.each(['notes.txt', 'notes.zzz', 'LICENSE'])('%s', async (file) => {
    let v = await open(file, 'He said |');
    type(v, '"');
    expect(show(v)).toBe('He said "|');
    v = await open(file, 'it|');
    type(v, "'");
    expect(show(v)).toBe("it'|");
    v = await open(file, 'see |');
    type(v, '(');
    expect(show(v)).toBe('see (|)');
    v = await open(file, 'a «b» c');
    type(v, '<');
    expect(show(v)).toBe('a <«b»> c');
    v = await open(file, 'a «b» c');
    type(v, '`');
    expect(show(v)).toBe('a `«b»` c');
    v = await open(file, 'a «b» c');
    type(v, '"');
    expect(show(v)).toBe('a "«b»" c');
  });
});

describe('光标后字符决定是否自动闭合括号(VSCode autoCloseBefore)', () => {
  it('光标后是 , . = 时也补右括号', async () => {
    for (const [doc, ch, want] of [
      ['f(|, b)', '(', 'f((|), b)'],
      ['a|.b', '[', 'a[|].b'],
      ['x|= 1', '(', 'x(|)= 1'],
    ] as const) {
      const v = await open('a.js', doc);
      type(v, ch);
      expect(show(v), doc).toBe(want);
    }
  });

  it('光标后是字母照旧不补', async () => {
    const v = await open('a.js', '|abc');
    type(v, '(');
    expect(show(v)).toBe('(|abc');
  });

  it('引号:JS / TS 不在集合里(其 autoCloseBefore 无引号),其它语言默认集合有', async () => {
    let v = await open('a.js', 'foo|"x"');
    type(v, '(');
    expect(show(v)).toBe('foo(|"x"');
    v = await open('a.py', 'foo|"x"');
    type(v, '(');
    expect(show(v)).toBe('foo(|)"x"');
  });

  it('语言包自己的括号表照旧(Python 三引号 / 前缀)', async () => {
    const v = await open('a.py', 'x = |');
    type(v, '"""');
    expect(show(v)).toBe('x = """|"""');
  });
});

// 第 334 轮 B:代码块此前只有 Crepe basicSetup 的 closeBrackets(before 只有 `)]}:;>`,包裹登记为自动补上)
describe('Markdown 代码块(Crepe 的 basicSetup + markdownCodeBlockTheme,语言按 language-data 懒加载)同代码文件', () => {
  async function openBlock(lang: string, marked: string): Promise<EditorView> {
    const support = await LanguageDescription.matchLanguageName(languages, lang)!.load();
    const ref = await open('ref.txt', marked);
    view = new EditorView({
      state: EditorState.create({
        doc: ref.state.doc,
        selection: ref.state.selection,
        extensions: [basicSetup, markdownCodeBlockTheme, support],
      }),
      parent: document.body,
    });
    ref.destroy();
    return view;
  }

  it('光标后是 . 也补右括号;选中文字键入 < 包裹;包裹后的右括号不当作自动补上', async () => {
    for (const [file, lang] of [
      ['a.js', 'js'],
      ['a.ts', 'ts'],
    ] as const) {
      for (const [doc, input, want] of [
        ['x|.y', '(', 'x(|).y'],
        ['«abc»', '<', '<«abc»>'],
        ['«abc»', '(', '(«abc»)'],
      ] as const) {
        const block = await openBlock(lang, doc);
        type(block, input);
        expect(show(block), `${lang} ${doc} ${input}`).toBe(want);
        const code = await open(file, doc);
        type(code, input);
        expect(show(code), `${file} ${doc} ${input}`).toBe(want);
      }
      for (const make of [() => openBlock(lang, '«abc»'), () => open(file, '«abc»')]) {
        const v = await make();
        type(v, '(');
        v.dispatch({ selection: { anchor: 4 } });
        type(v, ')');
        expect(show(v), lang).toBe('(abc)|)');
      }
    }
  });

  it('代码块语言的自动闭合表:Rust 不补单引号(同 .rs)', async () => {
    const v = await openBlock('rust', 'x |');
    type(v, "'");
    expect(show(v)).toBe("x '|");
  });

  it('⇧⌫ 仍成对删除自动补上的括号', async () => {
    const v = await openBlock('js', 'foo|');
    type(v, '(');
    expect(show(v)).toBe('foo(|)');
    press(v, 'Backspace', { shiftKey: true });
    expect(show(v)).toBe('foo|');
  });
});

describe('补丁接线', () => {
  it('deleteBracketPair 锚点对不上直接报错', () => {
    const onlyState =
      'let line = tr.state.doc.lineAt(tr.selection.main.head);\n value = value.update({ filter: from => from >= line.from && from <= line.to });';
    expect(() => patchCloseBracketsState(onlyState)).toThrow(/deleteBracketPair 锚点命中 0 次/);
  });
});
