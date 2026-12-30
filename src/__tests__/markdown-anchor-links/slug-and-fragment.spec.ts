// GitHub slug 规则(对照 VSCode githubSlugifier)、`#片段` 解析、源码模式链接地址提取。见同目录 README。
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { createSlugBuilder, githubSlug } from '@/panels/Editor/markdown-heading-slug';
import { markdownHeadings, parseMarkdownSource, resolveMarkdownFragment } from '@/panels/Editor/markdown-fragment';
import { linksOf } from '@/panels/Editor/markdown-document-links';
import { markdownLinkHrefAt } from '@/panels/Editor/codemirror-markdown-links';

describe('githubSlug(VSCode githubSlugifier / github-slugger)', () => {
  it.each([
    ['Install', 'install'],
    ['  Getting Started  ', 'getting-started'],
    ['Hello, World!', 'hello-world'],
    ['C++ & C#', 'c--c'],
    ['安装 指南', '安装-指南'],
    ['日本語の見出し', '日本語の見出し'],
    ['Emoji 🎉 party', 'emoji--party'],
    ['snake_case', 'snake_case'],
    ['a-b—c', 'a-bc'],
    ['Ünïcödé Ⅻ', 'ünïcödé-ⅻ'],
    ['tab\there', 'tabhere'],
    ['中文，标点。', '中文标点'],
  ])('%j → %j', (text, slug) => {
    expect(githubSlug(text)).toBe(slug);
  });

  it('重复标题依次加 -1 / -2;加后缀仍重名时继续递增;空标题不占 slug', () => {
    const add = createSlugBuilder();
    expect(['A', 'A', 'a', 'A-1', '', 'B'].map(add)).toEqual(['a', 'a-1', 'a-2', 'a-1-1', '', 'b']);
  });
});

describe('markdownHeadings:源码里的标题与 slug(与渲染一致的文字)', () => {
  it('ATX / setext / 引用与列表里的标题;代码块与 frontmatter 里的不算', () => {
    const src = [
      '---',
      'title: x',
      '---',
      '# Top',
      '',
      '    # indented code',
      '',
      '```',
      '# not heading',
      '```',
      'Setext',
      '------',
      '> ## Quoted',
      '- ### In list',
      '',
      '## Top ##',
    ].join('\n');
    expect(markdownHeadings(src).map((h) => [h.line, h.slug])).toEqual([
      [4, 'top'],
      [11, 'setext'],
      [13, 'quoted'],
      [14, 'in-list'],
      [16, 'top-1'],
    ]);
  });

  it('行内公式不计入 slug:多个标题一次解析,各自的公式区间对得上;超长 / 大量配不上的 `$` 不致卡顿', () => {
    const doc = ['# A $x$ b', '', '## plain', '', '## $5 and $10', '', '> # q $y$ r', '', 'S $z$', '===', ''].join('\n');
    expect(markdownHeadings(doc).map((h) => h.slug)).toEqual(['a--b', 'plain', '5-and-10', 'q--r', 's']);
    const many = Array.from({ length: 3000 }, (_, i) => `## H${i} $x_${i}$ ok\n`).join('\n');
    const unclosed = `# cost ${Array.from({ length: 5000 }, (_, i) => `$${i}`).join(' ')}\n`;
    const t0 = performance.now();
    expect(markdownHeadings(many)[2999]!.slug).toBe('h2999--ok');
    expect(markdownHeadings(unclosed)).toHaveLength(1);
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('行内标记取渲染文字:强调 / 删除线 / 行内代码 / 链接文字 / 去掉图片与 HTML / 转义 / 实体', () => {
    const src = '## *A* ~~b~~ `c_d` [e](http://x) ![img](y.png) <b>f</b> \\_g\\_ &amp; h';
    expect(markdownHeadings(src)[0]!.text).toBe('A b c_d e  f _g_ & h');
  });

  it('数字实体是代理码点 / 0 → U+FFFD(CommonMark),标题文字里不留孤立代理', () => {
    expect(markdownHeadings('## a &#xD800; b &#0; c')[0]!.text).toBe('a \uFFFD b \uFFFD c');
    expect(markdownHeadings('## &#x1F600;')[0]!.text).toBe('😀');
    // `#` 后跟制表符同样是 ATX 标题(CommonMark / Milkdown / markdown-it 都认;lezer 只认空格),含闭合 `#`、CRLF、打断段落
    expect(markdownHeadings('# a\n#\tb\n# c').map((h) => h.text)).toEqual(['a', 'b', 'c']);
    expect(markdownHeadings('##\tb ##\r\npara\n###\tc\n')).toMatchObject([
      { line: 1, text: 'b', slug: 'b' },
      { line: 3, text: 'c', slug: 'c' },
    ]);
    expect(markdownHeadings('#######\tx\n#\\tno\n    #\tcode\n')).toEqual([]);
    expect(resolveMarkdownFragment('x\n#\tb\n', 'b')).toEqual({ line: 2 });
  });
});

describe('resolveMarkdownFragment', () => {
  const src = ['# Intro', '', '## 安装', '', '## Intro', ''].join('\n');
  it('标题 slug:不区分大小写、片段 URL 解码、重复标题 -1', () => {
    expect(resolveMarkdownFragment(src, 'intro')).toEqual({ line: 1 });
    expect(resolveMarkdownFragment(src, 'INTRO-1')).toEqual({ line: 5 });
    expect(resolveMarkdownFragment(src, '%E5%AE%89%E8%A3%85')).toEqual({ line: 3 });
    expect(resolveMarkdownFragment(src, '安装')).toEqual({ line: 3 });
  });

  it('尖括号写法 `[b](<#Hello World>)`:片段按标题文字找(先 slugify;VSCode lookByLink);普通写法 %20 仍只按片段比', () => {
    const doc = ['# Hello World', '', '## A. B', ''].join('\n');
    expect(resolveMarkdownFragment(doc, 'Hello World')).toEqual({ line: 1 });
    expect(resolveMarkdownFragment(doc, 'A. B')).toEqual({ line: 3 });
    expect(resolveMarkdownFragment(doc, 'Hello%20World')).toBeNull();
  });

  it('单独的 \\r 也是换行:只用 CR 的文件里每个标题都能跳到,行号与编辑器一致', () => {
    expect(resolveMarkdownFragment('# a\r\r# b\r\r# c\r', 'b')).toEqual({ line: 3 });
    expect(resolveMarkdownFragment('x\r\n# a\r\n\r# b\r\n', 'b')).toEqual({ line: 4 });
  });
  it('引用里的 setext 标题:slug 不含下划线行的 `>`(`> > y` / `> > ===` → #y,同渲染出的标题 id;此前为 #y-)', () => {
    const quoted = 'text\n\n> > y\n> > ===\n';
    expect(resolveMarkdownFragment(quoted, 'y')).toEqual({ line: 3 });
    expect(markdownHeadings(quoted).map((h) => h.slug)).toEqual(['y']);
  });
  it('行号片段 L10 / L10,5 / 10 / L3-L5(取起点);找不到 → null', () => {
    expect(resolveMarkdownFragment(src, 'L10')).toEqual({ line: 10 });
    expect(resolveMarkdownFragment(src, 'l10,5')).toEqual({ line: 10, column: 5 });
    expect(resolveMarkdownFragment(src, '7')).toEqual({ line: 7 });
    expect(resolveMarkdownFragment(src, 'L3-L5')).toEqual({ line: 3 });
    expect(resolveMarkdownFragment(src, 'L0')).toBeNull();
    expect(resolveMarkdownFragment(src, 'nope')).toBeNull();
    expect(resolveMarkdownFragment(src, '%E0%A4%A')).toBeNull(); // 非法 percent 序列不抛
  });
  it('非 Markdown 文件(headings = false)只认行号:`# 注释` 不当标题', () => {
    expect(resolveMarkdownFragment('# intro\necho hi\n', 'intro', false)).toBeNull();
    expect(resolveMarkdownFragment('# intro\necho hi\n', 'L2', false)).toEqual({ line: 2 });
  });
});

describe('源码模式 Cmd/Ctrl+click:链接地址提取', () => {
  // 源码模式的 Markdown 语法同 CodeEditor(lang-markdown 默认 CommonMark:裸 URL 不是链接)
  const doc = '[A](#section-a) plain ![i](./img.png) <https://x.dev> [ref][r]\n\n[r]: ./ref.md\n';
  const state = EditorState.create({ doc, extensions: markdown() });
  ensureSyntaxTree(state, doc.length, 5000);
  const at = (needle: string) => markdownLinkHrefAt(state, doc.indexOf(needle) + 1);
  it.each([
    ['[A]', '#section-a'],
    ['#section-a', '#section-a'],
    ['![i]', './img.png'],
    ['<https', 'https://x.dev'],
  ])('点在 %j 上 → %j', (needle, href) => {
    expect(at(needle)).toBe(href);
  });
  it('不在链接上 / 引用式链接(无地址)→ null', () => {
    expect(at('plain')).toBeNull();
    expect(at('[ref]')).toBeNull();
  });
});

// 链接文字里的裸链接(GFM)也是 Link 下的 URL:此前 ⌘ 单击链接文字甚至地址本身都打开文字里的网址
describe('源码模式 Cmd/Ctrl+click:链接文字是裸链接', () => {
  const doc = 'see [https://a.com](./b.md) end\n\n[www.notes.md](./c.md)\n';
  const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) });
  ensureSyntaxTree(state, doc.length, 5000);
  it('点文字 / 点地址 → 打开地址', () => {
    expect(markdownLinkHrefAt(state, doc.indexOf('a.com') + 1)).toBe('./b.md');
    expect(markdownLinkHrefAt(state, doc.indexOf('./b.md') + 1)).toBe('./b.md');
    expect(markdownLinkHrefAt(state, doc.indexOf('notes') + 1)).toBe('./c.md');
  });
  it('没有地址的 `[https://a.com]` / `[www.a.com][nodef]`:点文字里的裸链接照常打开', () => {
    const d = 'see [https://a.com] here [www.a.com][nodef]\n';
    const st = EditorState.create({ doc: d, extensions: markdown({ base: markdownLanguage }) });
    ensureSyntaxTree(st, d.length, 5000);
    expect(markdownLinkHrefAt(st, d.indexOf('a.com') + 1)).toBe('https://a.com');
    expect(markdownLinkHrefAt(st, d.indexOf('www') + 1)).toBe('http://www.a.com'); // GFM 裸 www. 补 http://(同 remark-gfm)
  });
  // 标签有定义时是引用式链接(remark linkReference):文字不是可点的网址(此前打开了文字里的网址)
  it('标签有引用定义的 `[https://a.com][r]` / `[https://a.com][]` / `[https://a.com]`:不打开文字里的网址;无定义的 `![https://a.com]` 照常打开', () => {
    const at = (d: string, needle: string) => {
      const st = EditorState.create({ doc: d, extensions: markdown({ base: markdownLanguage }) });
      ensureSyntaxTree(st, d.length, 5000);
      return markdownLinkHrefAt(st, d.indexOf(needle) + 1);
    };
    expect(at('[https://a.com][r]\n\n[r]: ./r.md\n', 'a.com')).toBeNull();
    expect(at('[https://a.com][]\n\n[https://A.com]: ./r.md\n', 'a.com')).toBeNull();
    expect(at('[https://a.com]\n\n[https://a.com]: ./r.md\n', 'a.com')).toBeNull();
    expect(at('see ![https://a.com] here\n', 'a.com')).toBe('https://a.com');
  });

  // 只解析了前一部分(视口之后约 10 万字符)时,文档末尾的定义此前找不到 → 打开了文字里的网址;标签按 micromark 折叠大小写(ẞ ≡ ss)
  it('长文档末尾的引用定义、Unicode 大小写折叠的标签同样算有定义', () => {
    const d = `[https://a.com][r]\n\n${'word '.repeat(40000)}\n\n[r]: ./r.md\n`;
    const st = EditorState.create({ doc: d, extensions: markdown({ base: markdownLanguage }) });
    ensureSyntaxTree(st, 50, 5000);
    expect(markdownLinkHrefAt(st, 9)).toBeNull();
    const d2 = '[https://a.com][ẞ]\n\n[ss]: ./r.md\n';
    const st2 = EditorState.create({ doc: d2, extensions: markdown({ base: markdownLanguage }) });
    ensureSyntaxTree(st2, d2.length, 5000);
    expect(markdownLinkHrefAt(st2, 9)).toBeNull();
    // 全角空格 / NBSP 不是标签两端的空白(micromark normalizeIdentifier 只折叠 [\t\n\r ]):[　r] 与 [r] 不是同一个标签
    const d3 = '[https://a.com][\u3000r]\n\n[r]: ./r.md\n';
    const st3 = EditorState.create({ doc: d3, extensions: markdown({ base: markdownLanguage }) });
    ensureSyntaxTree(st3, d3.length, 5000);
    expect(markdownLinkHrefAt(st3, 9)).toBe('https://a.com');
  });
  it('查找文件引用只收地址', () => {
    expect(linksOf(parseMarkdownSource(doc)).map((l) => l.href)).toEqual(['./b.md', './c.md']);
  });
});

// 邮箱自动链接此前取出 `foo@bar.com`,当作相对路径打开文件、报打开失败;编辑 / 预览模式是 mailto:
describe('源码模式 Cmd/Ctrl+click:邮箱自动链接', () => {
  const doc = 'mail <foo@bar.com> and <mailto:x@y.z>\n';
  const state = EditorState.create({ doc, extensions: markdown() });
  ensureSyntaxTree(state, doc.length, 5000);
  it('<foo@bar.com> → mailto:;已带 scheme 的不变', () => {
    expect(markdownLinkHrefAt(state, doc.indexOf('foo@') + 1)).toBe('mailto:foo@bar.com');
    expect(markdownLinkHrefAt(state, doc.indexOf('mailto:') + 1)).toBe('mailto:x@y.z');
  });
});

describe('markdownLinkHrefAt:目标里的反斜杠转义(与编辑 / 预览模式、查找文件引用一致)', () => {
  const doc = [
    '[p](./a\\(b.md) [q](<./a\\<b\\>.md>) ![i](<./x\\>y.png> "t") [r](<./sp ace.md>)',
    '`[c](<./a\\<b\\>.md>)` <https://x.dev/a\\b>',
    '',
  ].join('\n');
  const state = EditorState.create({ doc, extensions: markdown() });
  ensureSyntaxTree(state, doc.length, 5000);
  const at = (needle: string, offset = 1) => markdownLinkHrefAt(state, doc.indexOf(needle) + offset);
  it.each([
    ['[p]', './a(b.md'],
    ['./a\\(', './a(b.md'],
    ['[q]', './a<b>.md'],
    ['<./a\\<', './a<b>.md'],
    ['b\\>.md>', './a<b>.md'],
    ['![i]', './x>y.png'],
    ['./x\\>', './x>y.png'],
    ['[r]', './sp ace.md'],
  ])('点在 %j 上 → %j', (needle, href) => {
    expect(at(needle)).toBe(href);
  });
  // 引用定义的目标与行内链接目标同一语法(CommonMark 4.7):此前当裸 URL,转义 / 字符引用原样保留,打开名字错的文件
  it.each([
    ['[r]: ./a\\(b.md\n', './a(b.md'],
    ['[s]: ./a&amp;b.md\n', './a&b.md'],
    ['[t]: <./a b.md> "t"\n', './a b.md'],
    // 尖括号里有转义的 `\<` / `\>`(路径补全的写法):lezer 认不出是定义,此前 ⌘ 单击没反应
    ['[u]: <./a\\<b\\>.md>\n', './a<b>.md'],
  ])('引用定义 %j 的目标 → %j', (d, href) => {
    const st = EditorState.create({ doc: `see [x]\n\n${d}`, extensions: markdown() });
    ensureSyntaxTree(st, st.doc.length, 5000);
    expect(markdownLinkHrefAt(st, st.doc.toString().indexOf('./a') + 2)).toBe(href);
  });
  it('脚注定义 / 代码块里的「引用定义」不当链接', () => {
    for (const d of ['[^u]: <./a\\<b\\>.md>\n', '```\n[u]: <./a\\<b\\>.md>\n```\n']) {
      const st = EditorState.create({ doc: `see\n\n${d}`, extensions: markdown() });
      ensureSyntaxTree(st, st.doc.length, 5000);
      expect(markdownLinkHrefAt(st, st.doc.toString().indexOf('./a') + 2), d).toBeNull();
    }
  });
  // 兜底只认真正的定义:定义不能打断段落、目标后只能跟标题(CommonMark 4.7);此前段落续行 / 后面跟着文字的也当链接打开
  it.each([
    ['para text\n[u]: <./a\\<b\\>.md>\n', null],
    ['para text\n[u]: <./a.md>\n', null],
    ['[u]: <./a\\<b\\>.md> garbage\n', null],
    ['[u]: <./a.md> garbage\n', null],
    ['[u]: <./a\\<b\\>.md> "title"\n', './a<b>.md'],
    ['> [u]: <./a\\<b\\>.md>\n', './a<b>.md'],
    ['- [u]: <./a\\<b\\>.md>\n', './a<b>.md'],
  ])('尖括号转义的引用定义兜底 %j → %j', (d, href) => {
    const st = EditorState.create({ doc: `see [u]\n\n${d}`, extensions: markdown() });
    ensureSyntaxTree(st, st.doc.length, 5000);
    expect(markdownLinkHrefAt(st, st.doc.toString().indexOf('./a') + 2)).toBe(href);
  });
  // 段落开头可以连着几条定义(CommonMark):第一条带转义尖括号、lezer 认不出时整段当段落,后面几条此前不认;点在 `>` 右半边(行尾)也不认
  it('连着的几条定义(含引用块里的续行)都认;点在行尾 `>` 之后也认', () => {
    const doc = 'see [a] [b] [c]\n\n[a]: <x\\<1.md>\n[b]: <y\\<2.md> "t"\n[c]: ./plain.md\n\n> [a]: <x\\<1.md>\n> [b]: <q\\<3.md>\n';
    const st = EditorState.create({ doc, extensions: markdown() });
    ensureSyntaxTree(st, st.doc.length, 5000);
    const at = (needle: string, d = 2) => markdownLinkHrefAt(st, doc.indexOf(needle) + d);
    expect(at('y\\<2')).toBe('y<2.md');
    expect(at('./plain')).toBe('./plain.md');
    expect(at('q\\<3')).toBe('q<3.md');
    expect(markdownLinkHrefAt(st, doc.indexOf('1.md>') + 5)).toBe('x<1.md');
  });
  it('标签全是空白的 `[ ]: 目标` 不是定义(CommonMark:标签至少一个非空白字符)', () => {
    for (const d of ['[ ]: ./blank.md\n', '[a]: <x\\<1.md>\n[ ]: ./blank.md\n']) {
      const st = EditorState.create({ doc: `see\n\n${d}`, extensions: markdown() });
      ensureSyntaxTree(st, st.doc.length, 5000);
      expect(markdownLinkHrefAt(st, st.doc.toString().indexOf('./blank') + 2), d).toBeNull();
    }
  });
  it('行内代码里的不算;自动链接不去转义', () => {
    expect(at('`[c]')).toBeNull();
    expect(at('./a\\<b\\>.md>)`')).toBeNull();
    expect(at('<https')).toBe('https://x.dev/a\\b');
  });
  // 第八十四轮审计 A 组:转义的方括号 `\[r](<./b.md>)` 是文字(Milkdown 渲染 / CommonMark 同),源码模式 ⌘ 单击兜底此前仍当链接
  it('`[` 前有奇数个反斜杠(转义的方括号)→ 不是链接;偶数个(反斜杠本身被转义)照常;`\\![i](<…>)` 只转义 `!`,仍是链接', () => {
    const d = ['\\[r](<./b.md>) x', '\\\\[s](<./c.md>)', '\\![i](<./d.md>)', '\\[a](<./e.md>) [t](<./f.md>)', ''].join('\n');
    const st = EditorState.create({ doc: d, extensions: markdown() });
    ensureSyntaxTree(st, d.length, 5000);
    const href = (needle: string) => markdownLinkHrefAt(st, d.indexOf(needle) + 1);
    expect(href('[r]')).toBeNull();
    expect(href('./b.md')).toBeNull();
    expect(href('[s]')).toBe('./c.md');
    expect(href('[i]')).toBe('./d.md');
    expect(href('[a]')).toBeNull();
    expect(href('[t]')).toBe('./f.md');
  });
});
