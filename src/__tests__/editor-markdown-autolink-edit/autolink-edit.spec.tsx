// @vitest-environment jsdom
// 真实 Crepe(不 mock):编辑模式里编辑自动链接(裸链接 / `<url>` / www. / 邮箱,文字 = 地址)的文字 → 地址跟随文字,保存结果文字与
// 地址一致;新文字不再是合法链接 → 按 GFM 只把合法开头当链接或去掉链接;`[文字](地址)` 不受影响(第五十轮审计 A2)。
// 就地改原文(configureSourceBlocks)与整块重写(只有 configureMarkdownStyle)两条序列化路径都查。见同目录 README.md。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { undo } from '@milkdown/kit/prose/history';
import { Mark } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { configureMarkdownStyle } from '../../panels/Editor/milkdown-markdown-style';
import { configureSourceBlocks } from '../../panels/Editor/milkdown-source-blocks';
import { configureMarkdownMath } from '../../panels/Editor/milkdown-math';
import { markdownWritingKeys } from '../../panels/Editor/milkdown-writing-keys';

const editors: Crepe[] = [];

/** 与 MilkdownEditor 相同的配置;verbatim = false → 不就地改原文(整块重写路径)。 */
async function open(markdown: string, verbatim = true): Promise<{ crepe: Crepe; view: EditorView; lossy: () => boolean }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.ImageBlock]: false } });
  configureMarkdownStyle(crepe, markdown);
  const blocks = verbatim ? configureSourceBlocks(crepe, markdown) : null;
  configureMarkdownMath(crepe);
  crepe.editor.use(markdownWritingKeys);
  editors.push(crepe);
  await crepe.create();
  return { crepe, view: crepe.editor.ctx.get<EditorView, 'editorView'>('editorView'), lossy: () => blocks?.lossy() ?? false };
}

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

function posAfter(view: EditorView, needle: string): number {
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos < 0 && node.isText && node.text!.includes(needle)) pos = p + node.text!.indexOf(needle) + needle.length;
  });
  if (pos < 0) throw new Error(`找不到 ${needle}`);
  return pos;
}

/** 文档里的链接:[文字, 地址](相邻同一链接 mark 的文字合并)。 */
function links(view: EditorView): [string, string][] {
  const out: [string, string][] = [];
  let last: { text: string; href: string; end: number } | null = null;
  view.state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    const mark = node.marks.find((m) => m.type.name === 'link');
    if (!mark) return;
    const href = mark.attrs.href as string;
    if (last && last.end === pos && last.href === href) {
      last.text += node.text!;
      last.end = pos + node.nodeSize;
      out[out.length - 1] = [last.text, href];
    } else {
      last = { text: node.text!, href, end: pos + node.nodeSize };
      out.push([node.text!, href]);
    }
  });
  return out;
}

/** 在 needle 之后插字(同用户打字:继承该处的 mark,链接 mark 是 inclusive 的)。 */
function typeAfter(view: EditorView, needle: string, text: string): void {
  view.dispatch(view.state.tr.insertText(text, posAfter(view, needle)));
}
function typeAt(view: EditorView, pos: number, text: string): void {
  view.dispatch(view.state.tr.insertText(text, pos));
}
/** 删掉 needle 之后的 n 个字符。 */
function deleteAfter(view: EditorView, needle: string, n: number): void {
  const at = posAfter(view, needle);
  view.dispatch(view.state.tr.delete(at, at + n));
}

const PARA = 'Para with https://example.com bare.\n';

for (const verbatim of [true, false]) {
  describe(verbatim ? '就地改原文' : '整块重写', () => {
    it('URL 末尾接着打字 → 地址跟随,保存成裸链接(审计复现步骤)', async () => {
      const { crepe, view } = await open(PARA, verbatim);
      typeAfter(view, 'https://example.com', '/p');
      expect(links(view)).toEqual([['https://example.com/p', 'https://example.com/p']]);
      expect(crepe.getMarkdown()).toBe('Para with https://example.com/p bare.\n');
    });

    it('URL 中间插字 / 删字 → 地址跟随', async () => {
      const a = await open(PARA, verbatim);
      typeAfter(a.view, 'https://exam', '-x');
      expect(links(a.view)).toEqual([['https://exam-xple.com', 'https://exam-xple.com']]);
      expect(a.crepe.getMarkdown()).toBe('Para with https://exam-xple.com bare.\n');
      const b = await open(PARA, verbatim);
      deleteAfter(b.view, 'https://', 1);
      expect(links(b.view)).toEqual([['https://xample.com', 'https://xample.com']]);
      expect(b.crepe.getMarkdown()).toBe('Para with https://xample.com bare.\n');
    });

    it('链接前紧挨着打字母 → 按 GFM 不再是链接(不写出 `x<https://…>`)', async () => {
      const a = await open(PARA, verbatim);
      typeAt(a.view, posAfter(a.view, 'Para with '), 'x');
      expect(links(a.view)).toEqual([]);
      // 整块重写时 remark 把文字里的 `://` 转义(防止被认作链接),解析回来同样是文字
      const esc = verbatim ? '://' : '\\://';
      expect(a.crepe.getMarkdown()).toBe(`Para with xhttps${esc}example.com bare.\n`);
      // 段首:打的字并进了链接(inclusive)→ 同样去掉链接
      const b = await open('https://example.com bare.\n', verbatim);
      typeAt(b.view, 1, 'x');
      expect(links(b.view)).toEqual([]);
      expect(b.crepe.getMarkdown()).toBe(`xhttps${esc}example.com bare.\n`);
    });

    // 第九十五轮审计 B 组 6:前一个可见字符是字母(`o`),Markdown 里紧挨链接的却是加粗收尾的 `*`(GFM 认链接)
    it.each([
      ['加粗', 'x **bo** https://a.b y\n', 'bo'],
      ['斜体 `_`', 'x _em_ https://a.b y\n', 'em'],
      ['删除线', 'x ~~st~~ https://a.b y\n', 'st'],
    ])('%s与裸链接之间的空格删掉 → 仍是链接(紧挨着的是定界符),保存读回同一链接', async (_label, md, word) => {
      const { crepe, view } = await open(md, verbatim);
      deleteAfter(view, word, 1);
      expect(links(view)).toEqual([['https://a.b', 'https://a.b']]);
      const again = await open(crepe.getMarkdown(), verbatim);
      expect(links(again.view)).toEqual([['https://a.b', 'https://a.b']]);
      expect(again.view.state.doc.textContent).toBe(view.state.doc.textContent);
    });

    it('URL 末尾打空格再打字 → 只有空格前的一段是链接', async () => {
      const { crepe, view } = await open(PARA, verbatim);
      typeAfter(view, 'https://example.com', ' more');
      expect(links(view)).toEqual([['https://example.com', 'https://example.com']]);
      expect(crepe.getMarkdown()).toBe('Para with https://example.com more bare.\n');
    });

    it('URL 末尾打句号 → 句号不算进链接(GFM)', async () => {
      const { crepe, view } = await open(PARA, verbatim);
      typeAfter(view, 'https://example.com', '.');
      expect(links(view)).toEqual([['https://example.com', 'https://example.com']]);
      expect(crepe.getMarkdown()).toBe('Para with https://example.com. bare.\n');
    });

    it('删掉协议 → 不再是链接', async () => {
      const { crepe, view } = await open(PARA, verbatim);
      deleteAfter(view, 'Para with ', 'https://'.length);
      expect(links(view)).toEqual([]);
      expect(crepe.getMarkdown()).toBe('Para with example.com bare.\n');
    });

    it('`<url>` 自动链接、www.、邮箱:地址跟随文字', async () => {
      const a = await open('See <https://example.com> now.\n', verbatim);
      typeAfter(a.view, 'https://example.com', '/p');
      expect(links(a.view)).toEqual([['https://example.com/p', 'https://example.com/p']]);
      expect(a.crepe.getMarkdown()).toBe('See <https://example.com/p> now.\n');
      const b = await open('See www.example.com now.\n', verbatim);
      typeAfter(b.view, 'www.example.com', '/p');
      expect(links(b.view)).toEqual([['www.example.com/p', 'http://www.example.com/p']]);
      expect(b.crepe.getMarkdown()).toBe('See www.example.com/p now.\n');
      const c = await open('Mail a@example.com now.\n', verbatim);
      typeAt(c.view, posAfter(c.view, 'Mail ') + 1, 'x');
      expect(links(c.view)).toEqual([['ax@example.com', 'mailto:ax@example.com']]);
      expect(c.crepe.getMarkdown()).toBe('Mail ax@example.com now.\n');
      const d = await open('See <ftp://files.example.com> now.\n', verbatim);
      typeAfter(d.view, 'ftp://files.example.com', '/x');
      expect(links(d.view)).toEqual([['ftp://files.example.com/x', 'ftp://files.example.com/x']]);
      expect(d.crepe.getMarkdown()).toBe('See <ftp://files.example.com/x> now.\n');
    });

    it('文字 ≠ 地址的链接改文字 → 地址不动', async () => {
      const a = await open('See [docs](https://example.com) now.\n', verbatim);
      typeAfter(a.view, 'docs', 'x');
      expect(links(a.view)).toEqual([['docsx', 'https://example.com']]);
      expect(a.crepe.getMarkdown()).toBe('See [docsx](https://example.com) now.\n');
      const b = await open('See [https://a.com](https://b.com) now.\n', verbatim);
      typeAfter(b.view, 'https://a.com', '/p');
      expect(links(b.view)).toEqual([['https://a.com/p', 'https://b.com']]);
    });

    // 第 136 轮审计 A1:同一块(或改动波及的相邻块)里有同地址的裸链接时,`[文字](地址)` 的链接 mark 与它相同 —— 是不是自动链接按
    // 这个链接自己的文字判定,不能按 mark 相等借用裸链接的认定(此前链接被去掉,保存成 `see tXt and …`,不报告写不出)
    it('同地址裸链接旁的 `[文字](地址)` 改文字 → 链接仍在、地址不动', async () => {
      const { crepe, view } = await open('see [tt](https://e.com/p) and https://e.com/p\n', verbatim);
      typeAfter(view, 't', 'X');
      expect(links(view)).toEqual([
        ['tXt', 'https://e.com/p'],
        ['https://e.com/p', 'https://e.com/p'],
      ]);
      expect(crepe.getMarkdown()).toBe('see [tXt](https://e.com/p) and https://e.com/p\n');
    });

    // 打开即改的路径:Crepe 的标题 id 同步(syncHeadingIdPlugin)打开时对标题 setNodeMarkup(只改块属性的结构性 ReplaceAroundStep),
    // 跟随把它当成编辑、波及下一段的裸链接 → 按 mark 相等误认标题链接。只改块属性 / 包裹的结构性步骤不算编辑文字,不触发跟随
    it('标题里的 `[文字](地址)`、下一段是同地址裸链接 → 打开不改文档;别处编辑后保存标题链接仍在', async () => {
      const md = '## [t](https://e.com/p)\n\nhttps://e.com/p\n\nother\n';
      const { crepe, view } = await open(md, verbatim);
      expect(links(view)).toEqual([
        ['t', 'https://e.com/p'],
        ['https://e.com/p', 'https://e.com/p'],
      ]);
      typeAfter(view, 'other', '!');
      expect(crepe.getMarkdown()).toBe('## [t](https://e.com/p)\n\nhttps://e.com/p\n\nother!\n');
    });

    it('去掉链接的网址所在段改成标题 / 包进引用(只改块属性 / 包裹)→ 不补回链接', async () => {
      for (const make of ['heading', 'blockquote'] as const) {
        // 网址在块首(结构性步骤的映射区间在块的两端)
        const { view } = await open('a@example.com mail\n', verbatim);
        const link = view.state.schema.marks.link!;
        view.dispatch(view.state.tr.removeMark(0, view.state.doc.content.size, link));
        expect(links(view)).toEqual([]);
        const end = view.state.doc.firstChild!.nodeSize;
        const tr =
          make === 'heading'
            ? view.state.tr.setNodeMarkup(0, view.state.schema.nodes.heading!, { level: 1 })
            : view.state.tr.wrap(view.state.doc.resolve(1).blockRange(view.state.doc.resolve(end - 1))!, [
                { type: view.state.schema.nodes.blockquote! },
              ]);
        view.dispatch(tr);
        expect(view.state.doc.firstChild!.type.name).toBe(make);
        expect(links(view), make).toEqual([]);
      }
    });

    // 第 137 轮审计 A2-2:代码块转成段落 / 标题(setBlockType,也是结构性 ReplaceAroundStep)—— 原本不可链接的文字变得可链接,
    // 按 GFM 补链接(保存成裸链接,不转义成 `https\://…` / `www\.…`);标题 id 同步、段落改标题(内容类型不变)仍不补
    it('代码块转成段落(⌘⌥0)/ 标题 → 里面的网址补链接,保存成裸链接', async () => {
      for (const make of ['paragraph', 'heading'] as const) {
        const { crepe, view } = await open('Intro\n\n```\nsee https://e.com/p and www.x.org\n```\n\nAfter\n', verbatim);
        expect(links(view)).toEqual([]);
        let at = -1;
        view.state.doc.forEach((node, pos) => {
          if (node.type.name === 'code_block') at = pos;
        });
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at + 2)));
        const type = view.state.schema.nodes[make]!;
        view.dispatch(view.state.tr.setBlockType(at + 1, at + 1, type, make === 'heading' ? { level: 2 } : null));
        expect(view.state.doc.child(1).type.name, make).toBe(make);
        expect(links(view), make).toEqual([
          ['https://e.com/p', 'https://e.com/p'],
          ['www.x.org', 'http://www.x.org'],
        ]);
        const prefix = make === 'heading' ? '## ' : '';
        expect(crepe.getMarkdown(), make).toBe(`Intro\n\n${prefix}see https://e.com/p and www.x.org\n\nAfter\n`);
      }
    });

    it('撤销 → 文字与地址一起回到原样', async () => {
      const { crepe, view } = await open(PARA, verbatim);
      typeAfter(view, 'https://example.com', '/p');
      undo(view.state, view.dispatch);
      expect(links(view)).toEqual([['https://example.com', 'https://example.com']]);
      expect(crepe.getMarkdown()).toBe(PARA);
    });

    // 第五十一轮审计 A2:链接后接全角标点 —— 链接与 GFM 解析保存结果的认定一致,保存时原文不变(不转义 `:` / `.`)
    it('裸链接后接全角标点「。」「，」→ 链接同 GFM(micromark)认定,保存原样、不转义', async () => {
      for (const [md, url, punct] of [
        ['Para with https://example.com bare.\n', 'https://example.com', '。'],
        ['Para with https://example.com bare.\n', 'https://example.com', '，'],
        ['See www.example.com now.\n', 'www.example.com', '。'],
      ] as const) {
        const { crepe, view } = await open(md, verbatim);
        typeAfter(view, url, punct);
        const out = crepe.getMarkdown();
        expect(out).toBe(md.replace(url, url + punct));
        expect(links(view)).toEqual(await savedLinks(out));
      }
    });

    // 第五十一轮审计 A4:续写 `.cn` / `?q=1`(逐键输入:先打的 `.` / `?` 一度是句末标点)→ 链接随后续字符延长,保存仍是裸链接
    it('续写 `.cn`、`?q=1`、邮箱 `.cn` → 地址跟随整段,保存为裸链接(不变成 `<url>`)', async () => {
      const a = await open(PARA, verbatim);
      typeKeys(a.view, 'https://example.com', '.cn');
      expect(links(a.view)).toEqual([['https://example.com.cn', 'https://example.com.cn']]);
      expect(a.crepe.getMarkdown()).toBe('Para with https://example.com.cn bare.\n');
      const b = await open(PARA, verbatim);
      typeKeys(b.view, 'https://example.com', '/p?q=1');
      expect(links(b.view)).toEqual([['https://example.com/p?q=1', 'https://example.com/p?q=1']]);
      expect(b.crepe.getMarkdown()).toBe('Para with https://example.com/p?q=1 bare.\n');
      const c = await open('Mail a@example.com now.\n', verbatim);
      typeKeys(c.view, 'a@example.com', '.cn');
      expect(links(c.view)).toEqual([['a@example.com.cn', 'mailto:a@example.com.cn']]);
      expect(c.crepe.getMarkdown()).toBe('Mail a@example.com.cn now.\n');
      // 中途停在标点处:标点仍是普通文字(GFM 不算进链接),保存原样
      const d = await open(PARA, verbatim);
      typeKeys(d.view, 'https://example.com', '/p?');
      expect(links(d.view)).toEqual([['https://example.com/p', 'https://example.com/p']]);
      expect(d.crepe.getMarkdown()).toBe('Para with https://example.com/p? bare.\n');
      // 只有尖括号才成立的(`<url>` 后紧跟文字):不把后面的文字并进链接
      const e = await open('See <https://example.com>abc now.\n', verbatim);
      typeAfter(e.view, 'https://example.com', '/p');
      expect(links(e.view)).toEqual([['https://example.com/p', 'https://example.com/p']]);
      expect(e.crepe.getMarkdown()).toBe('See <https://example.com/p>abc now.\n');
    });

    // 第五十一轮审计 A3:输入法组字期间不改文档,组字结束后补判
    it('输入法在链接末尾组字「中文」→ 组字期间不动,结束后地址跟随,保存为裸链接', async () => {
      for (const flush of ['compositionend', 'next-transaction'] as const) {
        const { crepe, view } = await open(PARA, verbatim);
        const at = posAfter(view, 'https://example.com');
        view.dispatch(view.state.tr.insertText('zhong', at).setMeta('composition', 1));
        view.dispatch(view.state.tr.insertText('中文', at, at + 5).setMeta('composition', 1));
        // 组字期间:地址不动(不改 mark)
        expect(links(view)).toEqual([['https://example.com中文', 'https://example.com']]);
        if (flush === 'compositionend') {
          view.dom.dispatchEvent(new Event('compositionend'));
          // 补判在 ProseMirror 收尾(endComposition 20ms 定时器)之后;轮询等到,不赌固定时长(高负载下定时器会晚到)
          await vi.waitFor(() => expect(links(view)).toEqual([['https://example.com中文', 'https://example.com中文']]), { timeout: 5_000 });
        } else {
          view.dispatch(view.state.tr.setSelection(view.state.selection));
        }
        expect(links(view)).toEqual([['https://example.com中文', 'https://example.com中文']]);
        const out = crepe.getMarkdown();
        expect(out).toBe('Para with https://example.com中文 bare.\n');
        expect(links(view)).toEqual(await savedLinks(out));
      }
    });

    // 第五十二轮审计 A1:普通文字随编辑成了链接形状(新打的网址 / www. / 邮箱、补上 `:`)→ 补链接,保存原样(不转义成 `https\://…`)
    it('新打的网址 / www. / 邮箱 → 成为链接,保存原样(不插反斜杠)', async () => {
      for (const [typed, link] of [
        [' see https://example.com done', ['https://example.com', 'https://example.com']],
        [' www.example.com ok', ['www.example.com', 'http://www.example.com']],
        [' mail a@example.com ok', ['a@example.com', 'mailto:a@example.com']],
      ] as const) {
        const { crepe, view } = await open('Start here\n\nTail.\n', verbatim);
        typeKeys(view, 'Start here', typed);
        expect(links(view), typed).toEqual([link]);
        const out = crepe.getMarkdown();
        expect(out, typed).toBe(`Start here${typed}\n\nTail.\n`);
        expect(links(view)).toEqual(await savedLinks(out));
      }
      // 新段落里打(没有原文对应,整块重写):原文件没有自动链接时同样裸写
      const { crepe, view } = await open('Start here\n', verbatim);
      view.dispatch(view.state.tr.split(posAfter(view, 'Start here')));
      let pos = posAfter(view, 'Start here') + 2;
      for (const ch of 'go https://example.com now') view.dispatch(view.state.tr.insertText(ch, pos++));
      expect(crepe.getMarkdown()).toBe('Start here\n\ngo https://example.com now\n');
    });

    it('普通文字中间补字成了网址(`https//…` 补 `:`)→ 成为链接,保存原样', async () => {
      const { crepe, view } = await open('Go https//example.com now\n', verbatim);
      typeAfter(view, 'Go https', ':');
      expect(links(view)).toEqual([['https://example.com', 'https://example.com']]);
      expect(crepe.getMarkdown()).toBe('Go https://example.com now\n');
    });

    it('只去掉链接(只改 mark)不补回;代码 / 代码块里不处理;`$` 不多转义', async () => {
      // 去掉链接(只改 mark,不算编辑文字):不立即补回(Markdown 里裸写的网址本就是链接,重新打开仍是链接)
      const b = await open(PARA, verbatim);
      const type = b.view.state.schema.marks.link!;
      const from = posAfter(b.view, 'Para with ');
      b.view.dispatch(b.view.state.tr.removeMark(from, from + 'https://example.com'.length, type));
      expect(links(b.view)).toEqual([]);
      // 保存:纯文字网址写不出(写成 `https\://…` 仍被 GFM 读成链接)—— 只差这一点照常保存,不报告写不出、不写回原文
      //(第九十六轮审计 B 组)
      expect(b.crepe.getMarkdown()).toBe('Para with https\\://example.com bare.\n');
      expect(b.lossy()).toBe(false);
      // 行内代码 / 代码块里打网址:不加链接
      const c = await open('Run `cmd` now\n\n```\ncode\n```\n', verbatim);
      typeAfter(c.view, 'cm', ' https://example.com ');
      typeAfter(c.view, 'code', ' https://example.com');
      expect(links(c.view)).toEqual([]);
      expect(c.crepe.getMarkdown()).toBe('Run `cm https://example.com d` now\n\n```\ncode https://example.com\n```\n');
      // 段落里有 `$`:网址照样成链接,`$` 不多转义
      const d = await open('Pay $5 now\n', verbatim);
      typeKeys(d.view, 'Pay $5 now', ' https://a.com');
      expect(links(d.view)).toEqual([['https://a.com', 'https://a.com']]);
      expect(d.crepe.getMarkdown()).toBe('Pay $5 now https://a.com\n');
    });

    it('新打的网址:一次撤销连同链接一起撤掉;粘贴纯文本网址同样是链接', async () => {
      const { crepe, view } = await open('Start here\n', verbatim);
      typeKeys(view, 'Start here', ' https://example.com');
      expect(links(view)).toEqual([['https://example.com', 'https://example.com']]);
      undo(view.state, view.dispatch);
      expect(links(view)).toEqual([]);
      expect(crepe.getMarkdown()).toBe('Start here\n');
      const b = await open('See  now\n', verbatim);
      b.view.dispatch(b.view.state.tr.setSelection(TextSelection.create(b.view.state.doc, posAfter(b.view, 'See '))));
      const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
      e.clipboardData = { files: [], types: ['text/plain'], getData: (t: string) => (t === 'text/plain' ? 'https://example.com/x' : '') };
      // 真实粘贴时编辑区有焦点(无焦点的粘贴不作用于文档,见 editor-clipboard)。获焦后:粘贴经上传插件的 instanceof ClipboardEvent、
      // 虚拟光标插件量 Range 矩形 —— jsdom 都没有,补上(同 editor-milkdown-structure-writeback/harness、editor-clipboard/milkdown-paste)
      const g = globalThis as unknown as { ClipboardEvent?: typeof Event };
      if (!g.ClipboardEvent) g.ClipboardEvent = class ClipboardEvent extends Event {};
      Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
      Range.prototype.getBoundingClientRect ??= () => new DOMRect();
      b.view.dom.focus();
      b.view.dom.dispatchEvent(e);
      b.view.dom.blur();
      expect(links(b.view)).toEqual([['https://example.com/x', 'https://example.com/x']]);
      expect(b.crepe.getMarkdown()).toBe('See https://example.com/x now\n');
    });
  });
}

/** 逐键输入(每个字符一次事务,同真实打字)。 */
function typeKeys(view: EditorView, needle: string, text: string): void {
  let pos = posAfter(view, needle);
  for (const ch of text) {
    view.dispatch(view.state.tr.insertText(ch, pos));
    pos += ch.length;
  }
}

/** 保存结果重新打开后的链接(= GFM 解析保存结果的认定)。 */
async function savedLinks(markdown: string): Promise<[string, string][]> {
  const { view } = await open(markdown);
  return links(view);
}

// 模糊测试(第五十二轮 seed 51 第 913 轮)最小化:GFM 认的邮箱 `a@example.-om`(域名段以 `-` 开头)不是合法的 CommonMark `<…>`
// 自动链接 —— 整块重写时不写成 `<a@example.-om>`(重新打开成了带尖括号的文字),写 `[文字](mailto:…)`
it('整块重写:`<…>` 不成立的同文链接写成 `[文字](地址)`', async () => {
  const { crepe, view } = await open('Mail ，a@example.-om now\n', false);
  expect(links(view)).toEqual([['a@example.-om', 'mailto:a@example.-om']]);
  typeAfter(view, 'now', '!');
  const out = crepe.getMarkdown();
  expect(out).toBe('Mail ，[a@example.-om](mailto:a@example.-om) now!\n');
  expect(await savedLinks(out)).toEqual(links(view));
});

// 第 137 轮审计 A2-1(性能):一段里有很多 `[文字](地址)` 时,段末打字的跟随判定须近线性(此前每段链接都与编辑前的全部链接段
// 逐个比 mark → 平方增长,N = 600 时每键 ~80ms、N = 1500 时 ~500ms)。计 Mark.eq 调用次数(不依赖机器快慢):链接数翻倍,次数
// 也只约翻倍(平方增长是 4 倍)
it('一段里很多 `[文字](地址)` + 末尾裸链接,段末打字:判定次数随链接数近线性增长,保存正确', async () => {
  const eqCalls = async (n: number): Promise<number> => {
    const parts = Array.from({ length: n }, (_, k) => `[t${k}](https://e.com/${k}%3)`);
    const { crepe, view } = await open(`${parts.join(' ')} https://e.com/end\n`);
    const spy = vi.spyOn(Mark.prototype, 'eq');
    for (const ch of 'abcde') typeAt(view, view.state.doc.firstChild!.nodeSize - 1, ch);
    const calls = spy.mock.calls.length;
    spy.mockRestore();
    expect(links(view).at(-1)).toEqual(['https://e.com/endabcde', 'https://e.com/endabcde']);
    expect(crepe.getMarkdown()).toBe(`${parts.join(' ')} https://e.com/endabcde\n`);
    for (const c of editors.splice(0)) await c.destroy();
    document.body.innerHTML = '';
    return calls;
  };
  const small = await eqCalls(150);
  const large = await eqCalls(300);
  expect(large / small).toBeLessThan(2.6);
}, 120_000);

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 第五十一轮审计 A2 / A3 / A4:链接附近随机逐键输入 / 删字后,编辑器里的链接与保存结果重新打开后的链接(GFM 认定)一致,文字不变
//(没有多出的转义、没有变成别的写法而丢字)。FUZZ_N / FUZZ_FROM / FUZZ_SEED 分段加大轮数(jsdom 每轮有残留)。
describe('模糊测试:链接附近随机编辑', () => {
  const DOCS = [
    'Para with https://example.com bare.\n',
    'See www.example.com now.\n',
    'Mail a@example.com now.\n',
    'Go https://example.com/p\n',
    '(see https://example.com/a)\n',
  ];
  const CHARS = ['.', '?', '。', '，', 'c', 'n', '/', ' ', ')', '(', '中', '=', '1', '-', ',', '!', ':', '#'];
  it('编辑器里的链接 = 保存结果解析回来的链接,文字一致', async () => {
    const rounds = Number(process.env.FUZZ_N ?? 30);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    const seed = Number(process.env.FUZZ_SEED ?? 51);
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      const md = DOCS[Math.floor(r() * DOCS.length)]!;
      const verbatim = r() < 0.5;
      const { crepe, view } = await open(md, verbatim);
      const start = posAfter(view, md.includes('Mail') ? 'Mail ' : md.split(/https|www/)[0]!);
      const ops: string[] = [];
      // 插字 / 删字混合;链接被打断、去掉后接着编辑使普通文字重新成为链接形状(先插字打断、再删掉它)同样要与保存结果一致
      //(第五十二轮审计 A1:普通文字随编辑成了链接形状 → 补链接)
      for (let k = 1 + Math.floor(r() * 8); k > 0; k -= 1) {
        const pos = Math.min(view.state.doc.content.size - 1, start - 1 + Math.floor(r() * 26));
        if (r() < 0.65) {
          const ch = CHARS[Math.floor(r() * CHARS.length)]!;
          ops.push(`+${pos}${ch}`);
          view.dispatch(view.state.tr.insertText(ch, pos));
        } else if (pos > 1) {
          ops.push(`-${pos}`);
          view.dispatch(view.state.tr.delete(pos - 1, pos));
        }
      }
      const out = crepe.getMarkdown();
      const reopened = await open(out);
      const ctx = `round ${round} ${verbatim ? 'verbatim' : 'rewrite'} ${JSON.stringify(md)} ${ops.join(' ')} → ${JSON.stringify(out)}`;
      // 段尾空白 Markdown 本来就不保留
      expect(reopened.view.state.doc.textContent, ctx).toBe(view.state.doc.textContent.trimEnd());
      expect(links(reopened.view), ctx).toEqual(links(view));
      for (const c of editors.splice(0)) await c.destroy();
      document.body.innerHTML = '';
    }
  }, 600_000);
});
