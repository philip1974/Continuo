// @vitest-environment jsdom
// BDD: editor-clipboard —— Markdown 编辑模式(真实 Crepe)粘贴:撤销断点、代码编辑器来的内容按 Markdown 解析、网页 HTML 的图片 title /
// 代码块语言。见同目录 README。
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { undo } from '@milkdown/kit/prose/history';
import { AllSelection, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { markdownWritingKeys } from '../../panels/Editor/milkdown-writing-keys';
import { configureMarkdownStyle } from '../../panels/Editor/milkdown-markdown-style';
import { configureMarkdownMath } from '../../panels/Editor/milkdown-math';
import {
  codeBlockLanguageFromDom,
  imagePasteSchema,
  pasteHistoryBoundary,
  strikethroughPasteSchema,
  taskListItemPasteSchema,
} from '../../panels/Editor/milkdown-paste';
import { EDITOR_CLIPBOARD_MIME } from '../../panels/Editor/codemirror-clipboard';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

beforeAll(() => {
  const rect = (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = rect;
});

const editors: Crepe[] = [];

/** 与 MilkdownEditor 相同的相关配置。 */
async function open(markdown: string): Promise<{ crepe: Crepe; view: EditorView }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.ImageBlock]: false } });
  configureMarkdownStyle(crepe, markdown);
  configureMarkdownMath(crepe);
  crepe.editor.use(markdownWritingKeys);
  crepe.editor.use(pasteHistoryBoundary);
  crepe.editor.use(imagePasteSchema);
  crepe.editor.use(strikethroughPasteSchema);
  crepe.editor.use(taskListItemPasteSchema);
  editors.push(crepe);
  await crepe.create();
  return { crepe, view: crepe.editor.ctx.get<EditorView, 'editorView'>('editorView') };
}

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

function paste(view: EditorView, data: Record<string, string>): void {
  const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  e.clipboardData = { files: [], types: Object.keys(data), getData: (t: string) => data[t] ?? '' };
  view.dom.focus(); // 真实粘贴时编辑区有焦点(无焦点的粘贴见下方「焦点不在编辑器」)
  view.dom.dispatchEvent(e);
}

function caretAtEnd(view: EditorView): void {
  view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
}

describe('粘贴前后断开撤销', () => {
  it('输入 → 粘贴 → 紧接着输入:撤销一次只撤掉后面的输入,再撤销撤掉粘贴', async () => {
    const { crepe, view } = await open('x\n');
    caretAtEnd(view);
    view.dispatch(view.state.tr.insertText('a'));
    paste(view, { 'text/plain': 'P' });
    await Promise.resolve();
    view.dispatch(view.state.tr.insertText('b'));
    expect(crepe.getMarkdown().trim()).toBe('xaPb');
    undo(view.state, view.dispatch);
    expect(crepe.getMarkdown().trim()).toBe('xaP');
    undo(view.state, view.dispatch);
    expect(crepe.getMarkdown().trim()).toBe('xa');
  });
});

describe('从代码编辑器复制来的内容', () => {
  it('按纯文本当 Markdown 解析,不用随附的高亮 HTML', async () => {
    const { crepe, view } = await open('');
    caretAtEnd(view);
    paste(view, {
      'text/plain': '# Title\n',
      'text/html': '<div style="white-space: pre;"><div><span># Title</span></div></div>',
      [EDITOR_CLIPBOARD_MIME]: JSON.stringify({ version: 1, linewise: true, multicursorText: null, mode: 'markdown' }),
    });
    expect(crepe.getMarkdown()).toContain('# Title');
    expect(view.state.doc.textContent).not.toContain('#');
  });
});

describe('粘贴网页 HTML', () => {
  it('图片 title 只取 title 属性,不回落到 alt', async () => {
    const { crepe, view } = await open('start\n');
    caretAtEnd(view);
    paste(view, { 'text/html': '<p><img src="a.png" alt="cat"></p>', 'text/plain': '' });
    const md = crepe.getMarkdown();
    expect(md).toContain('![cat](a.png)');
    expect(md).not.toContain('"cat"');
  });

  it('<s> / <strike> / <del> 都是删除线(第 324 轮 B2;上游只认 <del>)', async () => {
    const { crepe, view } = await open('');
    caretAtEnd(view);
    paste(view, { 'text/html': '<p>a <s>s1</s> <strike>s2</strike> <del>s3</del></p>', 'text/plain': 'a s1 s2 s3' });
    expect(crepe.getMarkdown().trim()).toBe('a ~~s1~~ ~~s2~~ ~~s3~~');
  });

  it('GitHub 渲染的任务列表(li 首个子元素是勾选框):保留勾选状态,勾选框不成为内容(第 324 轮 B3)', async () => {
    const { crepe, view } = await open('');
    caretAtEnd(view);
    paste(view, {
      'text/html':
        '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" checked disabled> done</li>' +
        '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled> todo</li><li>plain</li></ul>',
      'text/plain': 'done\ntodo\nplain',
    });
    expect(crepe.getMarkdown().trim()).toBe('- [x] done\n- [ ] todo\n- plain');
  });

  // 项间有空行的任务列表 GitHub 把勾选框包在 <p> 里(gh api /markdown 原样输出);也有包在 <label> 里的:此前勾选状态全丢
  it('勾选框包在 <p> / <label> 里(GitHub 松散任务列表):照样是任务项、保留勾选', async () => {
    const { crepe, view } = await open('');
    caretAtEnd(view);
    paste(view, {
      'text/html':
        '<ul class="contains-task-list">\n<li class="task-list-item">\n<p><input type="checkbox" class="task-list-item-checkbox" disabled aria-label="Incomplete task"> a</p>\n</li>\n' +
        '<li class="task-list-item">\n<p><input type="checkbox" class="task-list-item-checkbox" disabled checked=""> b</p>\n</li>\n</ul>',
      'text/plain': 'a\nb',
    });
    expect(crepe.getMarkdown().trim()).toBe('- [ ] a\n- [x] b');
    const other = await open('');
    caretAtEnd(other.view);
    paste(other.view, { 'text/html': '<ul><li><label><input type="checkbox" checked> done</label></li></ul>', 'text/plain': 'done' });
    expect(other.crepe.getMarkdown().trim()).toBe('- [x] done');
  });

  it('li 里勾选框前有文字 / 勾选框不在开头:不当任务项', async () => {
    const { crepe, view } = await open('');
    caretAtEnd(view);
    paste(view, { 'text/html': '<ul><li>see <input type="checkbox" checked> x</li></ul>', 'text/plain': 'see x' });
    expect(crepe.getMarkdown().trim()).toBe('- see x');
  });

  it('代码块语言取 class="language-*"', async () => {
    const { crepe, view } = await open('');
    caretAtEnd(view);
    paste(view, { 'text/html': '<pre><code class="language-python">x = 1</code></pre>', 'text/plain': 'x = 1' });
    expect(crepe.getMarkdown()).toContain('```python\nx = 1\n```');
  });

  it('<pre> 代码文本末尾的单个换行不成为代码块里多出的空行(同浏览器渲染)', async () => {
    const { crepe, view } = await open('');
    caretAtEnd(view);
    paste(view, { 'text/html': '<pre><code>def f(*args):\n    return 1\n</code></pre>', 'text/plain': '' });
    expect(crepe.getMarkdown().trim()).toBe('```\ndef f(*args):\n    return 1\n```');
  });

  it('ProseMirror 复制的代码块(data-pm-slice)末尾换行原样保留(那是代码块里真实的空行)', async () => {
    const { crepe, view } = await open('');
    caretAtEnd(view);
    paste(view, { 'text/html': '<pre data-pm-slice="0 0 []"><code>a\n</code></pre>', 'text/plain': '' });
    expect(crepe.getMarkdown().trim()).toBe('```\na\n\n```');
  });

  it('<pre> 里的 <br> 照旧是换行,去掉的只是末尾一个换行', async () => {
    const { crepe, view } = await open('');
    caretAtEnd(view);
    paste(view, { 'text/html': '<pre><code><span>a</span><br>b\n\n</code></pre>', 'text/plain': '' });
    expect(crepe.getMarkdown().trim()).toBe('```\na\nb\n\n```');
  });

  describe('首块是代码块 / 标题 / 列表等非段落块,光标在非空段落里:按块插入,不把首块并入当前段', () => {
    const pre = '<pre><code>def f(*args, **kw):\n    return a_b * 2</code></pre>';
    const code = '```\ndef f(*args, **kw):\n    return a_b * 2\n```';

    it('段尾粘代码块:代码块插在段后(代码与缩进原样,不转义)', async () => {
      const { crepe, view } = await open('para\n');
      caretAtEnd(view);
      paste(view, { 'text/html': pre, 'text/plain': '' });
      expect(crepe.getMarkdown().trim()).toBe(`para\n\n${code}`);
    });

    it('段中粘代码块:拆段,代码块插在两段之间', async () => {
      const { crepe, view } = await open('abcd\n');
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 3)));
      paste(view, { 'text/html': pre, 'text/plain': '' });
      expect(crepe.getMarkdown().trim()).toBe(`ab\n\n${code}\n\ncd`);
    });

    it('段首粘代码块:插在段前', async () => {
      const { crepe, view } = await open('para\n');
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
      paste(view, { 'text/html': pre, 'text/plain': '' });
      expect(crepe.getMarkdown().trim()).toBe(`${code}\n\npara`);
    });

    it('段尾粘标题 + 段落:标题成块,末块仍并入其后', async () => {
      const { crepe, view } = await open('para\n');
      caretAtEnd(view);
      paste(view, { 'text/html': '<h2>Title</h2><p>body</p>', 'text/plain': '' });
      expect(crepe.getMarkdown().trim()).toBe('para\n\n## Title\n\nbody');
    });

    it('段尾粘有序列表:起始编号与子列表嵌套保留', async () => {
      const { crepe, view } = await open('para\n');
      caretAtEnd(view);
      paste(view, { 'text/html': '<ol start="3"><li>a<ul><li>b</li></ul></li><li>c</li></ol>', 'text/plain': '' });
      expect(crepe.getMarkdown().trim()).toBe('para\n\n3. a\n   - b\n4. c');
    });

    it('首块是段落 / 行内 HTML / 纯文本:仍并入当前段', async () => {
      const { crepe, view } = await open('para\n');
      caretAtEnd(view);
      paste(view, { 'text/html': '<b>x</b>', 'text/plain': 'x' });
      paste(view, { 'text/html': '<p>y</p><h2>T</h2>', 'text/plain': '' });
      paste(view, { 'text/plain': 'z' });
      expect(crepe.getMarkdown().trim()).toBe('para**x**y\n\n## Tz');
    });

    it('空段里粘贴:代码块替换空段(不多空段)', async () => {
      const { crepe, view } = await open('para\n\n\n');
      view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.paragraph!.create()));
      caretAtEnd(view);
      paste(view, { 'text/html': pre, 'text/plain': '' });
      expect(crepe.getMarkdown().trim()).toBe(`para\n\n${code}`);
    });
  });

  it('语言来源的优先次序与形状校验', () => {
    const pre = (html: string): HTMLElement => {
      const d = document.createElement('div');
      d.innerHTML = html;
      return d.firstElementChild as HTMLElement;
    };
    expect(codeBlockLanguageFromDom(pre('<pre data-language="ts"><code class="language-js"></code></pre>'))).toBe('ts');
    expect(codeBlockLanguageFromDom(pre('<pre data-lang="rust"><code></code></pre>'))).toBe('rust');
    expect(codeBlockLanguageFromDom(pre('<pre><code class="hljs lang-go"></code></pre>'))).toBe('go');
    expect(codeBlockLanguageFromDom(pre('<pre class="language-c++"><code></code></pre>'))).toBe('c++');
    expect(codeBlockLanguageFromDom(pre('<pre data-language="a b"><code></code></pre>'))).toBe('');
    expect(codeBlockLanguageFromDom(pre('<pre><code class="highlight"></code></pre>'))).toBe('');
  });
});

describe('复制的纯文本', () => {
  const MD = '**Bold** and [link](https://x.example/p) here\n\nSecond `code`\n';
  const copiedText = (view: EditorView): string => {
    return (view as unknown as { serializeForClipboard(s: unknown): { text: string } }).serializeForClipboard(
      new AllSelection(view.state.doc).content(),
    ).text;
  };

  it('只读预览:渲染文字(无 ** 与链接地址),块间空一行(VSCode 预览复制所见文字)', async () => {
    const { crepe, view } = await open(MD);
    crepe.setReadonly(true);
    expect(copiedText(view)).toBe('Bold and link here\n\nSecond code');
  });

  it('只读预览:行内公式为 $…$ 源文字、图片为 alt、脚注引用为所见编号(不丢原子节点)', async () => {
    const { crepe, view } = await open('Energy $E=mc^2$ and ![alt text](a.png) note[^1]\n\n[^1]: Foot\n');
    crepe.setReadonly(true);
    expect(copiedText(view)).toContain('Energy $E=mc^2$ and alt text note1');
  });

  it('只读预览:表格单元格以 Tab 分列、行以换行分隔;列表每项一行(不空行),列表之间空一行', async () => {
    const { crepe, view } = await open('| a | b |\n| --- | --- |\n| 1 | 2 |\n\n- one\n- two\n  - nested\n\nafter\n');
    crepe.setReadonly(true);
    expect(copiedText(view)).toBe('a\tb\n1\t2\n\none\ntwo\nnested\n\nafter');
  });

  it('只读预览里 mod+A:选中整篇文档(不交给浏览器整页全选),复制得整篇渲染文字', async () => {
    const { crepe, view } = await open(MD);
    crepe.setReadonly(true);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
    const e = new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', ctrlKey: true, bubbles: true, cancelable: true });
    view.dom.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(view.state.selection.from).toBe(0);
    expect(view.state.selection.to).toBe(view.state.doc.content.size);
    expect(document.getSelection()?.toString()).toContain('Second');
  });

  it('只读预览:脚注定义前带所见编号(dt 为 label,dd 为内容,浏览器复制为两行)', async () => {
    const { crepe, view } = await open('note[^1]\n\n[^1]: Foot text\n');
    crepe.setReadonly(true);
    expect(copiedText(view)).toBe('note1\n\n1\nFoot text');
  });

  it('只读预览里焦点在代码块工具按钮(复制 / 语言)时 mod+A:同样只选中整篇预览;焦点在代码块编辑器里不接管', async () => {
    const { crepe, view } = await open('intro\n\n```js\nlet a = 1;\n```\n');
    crepe.setReadonly(true);
    await vi.waitFor(() => expect(view.dom.querySelector('.milkdown-code-block .copy-button')).not.toBeNull());
    const press = (target: Element): KeyboardEvent => {
      const e = new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', ctrlKey: true, bubbles: true, cancelable: true });
      target.dispatchEvent(e);
      return e;
    };
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
    expect(press(view.dom.querySelector('.milkdown-code-block .copy-button')!).defaultPrevented).toBe(true);
    expect(view.state.selection).toBeInstanceOf(AllSelection);
    expect(document.getSelection()?.toString()).toContain('intro');
    // 随后 ⌘C 的 copy 事件目标在代码块工具条(选区起点在代码块里时如此):同样写入预览序列化,不走浏览器默认复制
    const data = new Map<string, string>();
    const copy = new Event('copy', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    copy.clipboardData = { clearData: () => data.clear(), setData: (t: string, v: string) => data.set(t, v) };
    view.dom.querySelector('.milkdown-code-block .copy-button')!.dispatchEvent(copy);
    expect(copy.defaultPrevented).toBe(true);
    expect(data.get('text/plain')).toBe('intro\n\nlet a = 1;');

    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
    // 代码块编辑器自己处理 mod+A(只全选该块),预览选区不变
    press(view.dom.querySelector('.milkdown-code-block .cm-content')!);
    expect(view.state.selection).toBeInstanceOf(TextSelection);
  });

  it('编辑模式:仍为 Markdown 源码', async () => {
    const { view } = await open(MD);
    const text = copiedText(view);
    expect(text).toContain('**Bold**');
    expect(text).toContain('[link](https://x.example/p)');
  });
});

describe('焦点不在编辑器(DOM 选区仍留在正文 / 代码块里:焦点在 tab / 树行 / Modal 按钮)', () => {
  function clip(target: Element, type: 'copy' | 'cut' | 'paste'): { e: Event; written: Map<string, string> } {
    const written = new Map<string, string>();
    const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    e.clipboardData = {
      files: [],
      types: type === 'paste' ? ['text/plain'] : [],
      getData: (t: string) => (type === 'paste' && t === 'text/plain' ? 'P' : ''),
      clearData: () => written.clear(),
      setData: (t: string, v: string) => written.set(t, v),
    };
    target.dispatchEvent(e);
    return { e, written };
  }

  it('正文选区:复制 / 剪切 / 粘贴都阻止默认、不写剪贴板、不改文档;焦点回到编辑区后照常', async () => {
    const { crepe, view } = await open('# Title\n\nbody\n');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 6)));
    const button = document.body.appendChild(document.createElement('button'));
    button.focus();
    for (const type of ['copy', 'cut', 'paste'] as const) {
      const { e, written } = clip(view.dom.querySelector('h1')!, type);
      expect(e.defaultPrevented).toBe(true);
      expect(written.size).toBe(0);
    }
    expect(crepe.getMarkdown()).toBe('# Title\n\nbody\n');
    view.dom.focus();
    const { written } = clip(view.dom.querySelector('h1')!, 'cut');
    expect(written.get('text/plain')).toBe('Title');
    expect(crepe.getMarkdown()).not.toContain('Title');
  });

  it('代码块(内嵌 CodeMirror)里的选区:同样不复制 / 剪切 / 粘贴;焦点在代码块编辑器里照常', async () => {
    const { crepe, view } = await open('```js\nlet a = 1;\n```\n');
    await vi.waitFor(() => expect(view.dom.querySelector('.milkdown-code-block .cm-content')).not.toBeNull());
    const content = view.dom.querySelector<HTMLElement>('.milkdown-code-block .cm-content')!;
    const button = document.body.appendChild(document.createElement('button'));
    button.focus();
    for (const type of ['copy', 'cut', 'paste'] as const) {
      const { e, written } = clip(content, type);
      expect(e.defaultPrevented).toBe(true);
      expect(written.size).toBe(0);
    }
    expect(crepe.getMarkdown()).toBe('```js\nlet a = 1;\n```\n');
    content.focus();
    clip(content, 'paste');
    expect(crepe.getMarkdown()).toContain('P');
  });

  it('只读预览不拦(预览不可获焦,复制靠选区;见上方「复制的纯文本」)', async () => {
    const { crepe, view } = await open('# Title\n');
    crepe.setReadonly(true);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 6)));
    document.body.appendChild(document.createElement('button')).focus();
    const { written } = clip(view.dom.querySelector('h1')!, 'copy');
    expect(written.get('text/plain')).toBe('Title');
  });
});
