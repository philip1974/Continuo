// @vitest-environment jsdom
// BDD: editor-emmet —— 补全项 / 不弹的位置 / 噪声 / html 内嵌 / 设置 / Tab / 命令。真实 CodeMirror + 编辑器同款语言扩展
//(CodeEditor 的 pickLanguage / loadedLanguage 随语言挂上 Emmet)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState, StateEffect } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { history, indentWithTab, undo } from '@codemirror/commands';
import { ensureSyntaxTree } from '@codemirror/language';
import {
  acceptCompletion,
  CompletionContext,
  completionStatus,
  currentCompletions,
  selectedCompletion,
  type Completion,
  type CompletionResult,
  type CompletionSource,
} from '@codemirror/autocomplete';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, loadedLanguage, pickLanguage } from '@/panels/Editor/CodeEditor';
import { emmetSyntaxFor, expandEmmetAbbreviation, loadEmmetCore } from '@/panels/Editor/codemirror-emmet';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';
import { EMMET_SHOW_EXPANDED_ABBREVIATION, EMMET_TRIGGER_EXPANSION_ON_TAB } from '@/plugins/settings/core-setting-specs';
import { translate } from '@/i18n';

let views: EditorView[] = [];

beforeEach(async () => {
  useSettingsValuesStore.setState({ values: {} });
  await loadEmmetCore();
});
afterEach(() => {
  for (const v of views) v.destroy();
  views = [];
});

/** 按文件名建编辑器(语言 + Emmet 同 CodeEditor);`|` 标光标(可多个 = 多光标,最后一个为主光标),`[[` `]]` 之间为选区(可选)。 */
async function editor(fileName: string, marked: string): Promise<EditorView> {
  let doc = marked;
  let selection: EditorSelection;
  const open = doc.indexOf('[[');
  if (open >= 0) {
    doc = doc.replace('[[', '');
    const close = doc.indexOf(']]');
    doc = doc.replace(']]', '');
    selection = EditorSelection.single(open, close);
  } else {
    const cursors: number[] = [];
    for (let pos = doc.indexOf('|'); pos >= 0; pos = doc.indexOf('|')) {
      cursors.push(pos);
      doc = doc.slice(0, pos) + doc.slice(pos + 1);
    }
    selection = EditorSelection.create(
      cursors.map((p) => EditorSelection.cursor(p)),
      cursors.length - 1,
    );
  }
  const desc = languageDescriptionFor(fileName);
  const lang = desc ? loadedLanguage(fileName, await desc.load()) : pickLanguage(fileName);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection,
      extensions: [lang, history(), EditorState.allowMultipleSelections.of(true), keymap.of([indentWithTab])],
    }),
    parent: document.body,
  });
  ensureSyntaxTree(view.state, view.state.doc.length, 5000);
  views.push(view);
  return view;
}

interface EmmetItem {
  readonly result: CompletionResult;
  readonly option: Completion;
}

/** 光标处补全源给出的 Emmet 项(没有 → null)。 */
async function emmetItem(view: EditorView, explicit = false): Promise<EmmetItem | null> {
  const { state } = view;
  const pos = state.selection.main.head;
  const sources = state.languageDataAt<CompletionSource | readonly Completion[]>('autocomplete', pos);
  for (const source of sources) {
    if (typeof source !== 'function') continue;
    const result = await source(new CompletionContext(state, pos, explicit));
    const option = result?.options.find((o) => o.type === 'emmet');
    if (result && option) return { result, option };
  }
  return null;
}

/** 接受 Emmet 补全项(回车接受走同一 apply)。 */
async function accept(view: EditorView): Promise<void> {
  const item = await emmetItem(view);
  expect(item).not.toBeNull();
  const { result, option } = item!;
  if (typeof option.apply !== 'function') throw new Error('Emmet 项应以片段插入');
  option.apply(view, option, result.from, result.to ?? view.state.selection.main.head);
}

const text = (view: EditorView) => view.state.doc.toString();
const cursor = (view: EditorView) => view.state.selection.main.head;
const cursors = (view: EditorView) => view.state.selection.ranges.map((r) => [r.from, r.to]);

function pressTab(view: EditorView): void {
  runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }), 'editor');
}

describe('补全项:回车接受展开成片段', () => {
  it('HTML `ul>li*3` → 一项「Emmet 缩写」,接受后展开为 ul + 三个 li(按缩进单位),光标在第一个 li 里', async () => {
    const view = await editor('index.html', '<body>\nul>li*3|\n</body>');
    const item = await emmetItem(view);
    expect(item?.option.label).toBe('ul>li*3');
    expect(item?.option.detail).toBe(translate('editor.emmet.abbreviation'));
    // 详情预览保留行首 tab(第 172 轮 B 组 2:CodeMirror .cm-completionInfo 是 pre-line,纯字符串的缩进被合并;VSCode suggest.css
    // `.docs { white-space: pre-wrap }`),tab 宽度同编辑器 tabSize
    const info = item?.option.info;
    if (typeof info !== 'function') throw new Error('Emmet 预览应以节点给出');
    const node = (await info(item!.option)) as HTMLElement;
    expect(node.textContent).toBe('<ul>\n\t<li></li>\n\t<li></li>\n\t<li></li>\n</ul>');
    expect(node.style.whiteSpace).toBe('pre-wrap');
    expect(node.style.getPropertyValue('tab-size')).toBe(String(view.state.tabSize));
    await accept(view);
    expect(text(view)).toBe('<body>\n<ul>\n  <li></li>\n  <li></li>\n  <li></li>\n</ul>\n</body>');
    expect(cursor(view)).toBe(text(view).indexOf('<li>') + '<li>'.length);
  });

  it('JSX(.tsx / .jsx)`div.a` → `<div className="a"></div>`;`label[for=x]` → htmlFor', async () => {
    for (const file of ['App.tsx', 'App.jsx']) {
      const view = await editor(file, 'const x = <section>div.a|</section>;');
      await accept(view);
      expect(text(view)).toBe('const x = <section><div className="a"></div></section>;');
    }
    const label = await editor('App.tsx', 'return (\n  label[for=x]|\n);');
    await accept(label);
    expect(text(label)).toContain('<label htmlFor="x"></label>');
  });

  it('.js / .ts 不给(VSCode 的 .js 是 javascript,不是 javascriptreact)', async () => {
    for (const file of ['a.js', 'a.ts', 'a.mjs']) {
      expect(await emmetItem(await editor(file, 'const x = <div>div.a|</div>;'))).toBeNull();
    }
  });

  it('CSS 规则体里 `m10` → 标题即展开文本 `margin: 10px;`,接受后替换缩写', async () => {
    const view = await editor('a.css', 'a {\n  m10|\n}');
    const item = await emmetItem(view);
    expect(item?.option.label).toBe('margin: 10px;');
    await accept(view);
    expect(text(view)).toBe('a {\n  margin: 10px;\n}');
  });

  it('按文本打开的 svg(XML)同样给标记缩写', async () => {
    const view = await editor('icon.svg', '<svg>\n  g>rect|\n</svg>');
    await accept(view);
    expect(text(view)).toContain('<g>');
    expect(text(view)).toContain('<rect></rect>');
  });
});

describe('不弹的位置', () => {
  const none: ReadonlyArray<readonly [string, string]> = [
    ['a.html', '<!-- ul>li*3| -->'],
    ['a.html', '<div class="ul>li|"></div>'],
    ['a.html', '<div ul|></div>'],
    ['a.html', '<script>\nlet x = div.a|\n</script>'],
    ['a.html', '// ul>li|'],
    ['a.css', '/* m10| */'],
    ['a.css', 'a { content: "m10|" }'],
    ['a.css', 'm10|'],
    ['a.css', 'a { color: m10| }'],
    ['a.tsx', '// div.a|'],
    ['a.tsx', 'const s = "div.a|";'],
    ['a.tsx', 'const s = `div.a|`;'],
    ['a.tsx', 'const x = <div className="div.a|" />;'],
    ['a.md', '# t\n\nul>li|'],
  ];
  it.each(none)('%s: %j', async (file, doc) => {
    expect(await emmetItem(await editor(file, doc))).toBeNull();
  });
});

describe('噪声', () => {
  it('HTML 认不出的单词 / `..` / 普通文字后的句点不给;已知标签与 `!` 照常', async () => {
    for (const doc of ['<p>hello|</p>', '<p>..|</p>', '<p>end.|</p>']) {
      expect(await emmetItem(await editor('a.html', doc)), doc).toBeNull();
    }
    expect((await emmetItem(await editor('a.html', '<p>span|</p>')))?.option.label).toBe('span');
    expect((await emmetItem(await editor('a.html', '!|')))?.option.label).toBe('!');
  });

  it('JSX 里 `this.x` / `a[i]` / `console.log` / `props.value` 不给;`Foo`、`div.a` 照常', async () => {
    for (const doc of ['this.state|', 'list[i]|', 'console.log|', 'props.value|']) {
      expect(await emmetItem(await editor('a.tsx', `return ${doc}`)), doc).toBeNull();
    }
    expect((await emmetItem(await editor('a.tsx', 'return Foo|')))?.option.label).toBe('Foo');
    expect((await emmetItem(await editor('a.tsx', 'return div.a|')))?.option.label).toBe('div.a');
  });

  it('CSS:长于 4 个字符的属性名前缀(`displ`)与模糊匹配出的不相干属性(`width` → widows)不给', async () => {
    expect(await emmetItem(await editor('a.css', 'a { displ| }'))).toBeNull();
    expect(await emmetItem(await editor('a.css', 'a { width| }'))).toBeNull();
    expect((await emmetItem(await editor('a.css', 'a { p| }')))?.option.label).toBe('padding: ;');
  });

  it('不展开正在输入的开始标签 `<div`', async () => {
    expect(await emmetItem(await editor('a.html', '<div|'))).toBeNull();
  });
});

describe('html 内嵌样式', () => {
  it('<style> 规则体里按 css,style="" 里按 css', async () => {
    const style = await editor('a.html', '<style>\na {\n  m10|\n}\n</style>');
    expect((await emmetItem(style))?.option.label).toBe('margin: 10px;');
    const attr = await editor('a.html', '<div style="m10|"></div>');
    expect((await emmetItem(attr))?.option.label).toBe('margin: 10px;');
  });
});

describe('设置 emmet.showExpandedAbbreviation', () => {
  const set = (value: string) => useSettingsValuesStore.setState({ values: { [EMMET_SHOW_EXPANDED_ABBREVIATION.id]: value } });

  it('never → 都不给;inMarkupAndStylesheetFilesOnly → html / css 给,tsx 与 php 不给;always → 都给', async () => {
    const html = await editor('a.html', 'ul>li|');
    const css = await editor('a.css', 'a { m10| }');
    const tsx = await editor('a.tsx', 'return div.a|');
    set('never');
    for (const v of [html, css, tsx]) expect(await emmetItem(v)).toBeNull();
    set('inMarkupAndStylesheetFilesOnly');
    expect(await emmetItem(html)).not.toBeNull();
    expect(await emmetItem(css)).not.toBeNull();
    expect(await emmetItem(tsx)).toBeNull();
    expect(emmetSyntaxFor('a.php', 'php')).toEqual({ syntax: 'html', mapped: true });
    set('always');
    for (const v of [html, css, tsx]) expect(await emmetItem(v)).not.toBeNull();
  });
});

describe('Tab', () => {
  it('默认(triggerExpansionOnTab 关)Tab 照常缩进,不展开', async () => {
    const view = await editor('a.html', 'ul>li|');
    pressTab(view);
    expect(text(view)).toBe('  ul>li');
  });

  it('打开 triggerExpansionOnTab → Tab 展开光标前的缩写;前一个字符是空白 / 不是有效缩写时照常缩进', async () => {
    useSettingsValuesStore.setState({ values: { [EMMET_TRIGGER_EXPANSION_ON_TAB.id]: true } });
    const view = await editor('a.html', 'ul>li|');
    pressTab(view);
    expect(text(view)).toBe('<ul>\n  <li></li>\n</ul>');
    const space = await editor('a.html', 'ul>li |');
    pressTab(space);
    expect(text(space)).toBe('  ul>li ');
    const comment = await editor('a.html', '<!-- p| -->');
    pressTab(comment);
    expect(text(comment)).toBe('  <!-- p -->');
  });
});

describe('命令「Emmet: 展开缩写」', () => {
  it('展开光标前的缩写(不做噪声过滤:abc → <abc></abc>);html 里 `<div|` 展开 div', async () => {
    const view = await editor('a.html', '<p>abc|</p>');
    expect(expandEmmetAbbreviation(view)).toBe(true);
    expect(text(view)).toBe('<p><abc></abc></p>');
    const open = await editor('a.html', '<div|');
    expandEmmetAbbreviation(open);
    expect(text(open)).toBe('<div></div>');
  });

  it('有选区 → 以选中文字作缩写替换选区', async () => {
    const view = await editor('a.css', 'a { [[m10]] }');
    expandEmmetAbbreviation(view);
    expect(text(view)).toBe('a { margin: 10px; }');
  });

  it('不支持 Emmet 的文件 / 位置无操作', async () => {
    const txt = await editor('a.txt', 'ul>li|');
    expect(expandEmmetAbbreviation(txt)).toBe(false);
    expect(text(txt)).toBe('ul>li');
    const comment = await editor('a.css', '/* m10| */');
    expandEmmetAbbreviation(comment);
    expect(text(comment)).toBe('/* m10 */');
  });
});

describe('性能:只看光标附近一段', () => {
  it('超长行里仍按光标前的缩写给项(不取整行)', async () => {
    const view = await editor('a.html', `<p>${'x'.repeat(200_000)} ul>li|</p>`);
    expect((await emmetItem(view))?.option.label).toBe('ul>li');
  });
});

describe('最终跳转位(VSCode SnippetParser.ensureFinalTabstop)', () => {
  it('单元素缩写展开后光标在元素里;再按 Tab 跳到展开结果末尾、退出片段,不缩进', async () => {
    useSettingsValuesStore.setState({ values: { [EMMET_TRIGGER_EXPANSION_ON_TAB.id]: true } });
    const view = await editor('a.html', '<p>\ndiv|\n</p>');
    pressTab(view);
    expect(text(view)).toBe('<p>\n<div></div>\n</p>');
    expect(cursor(view)).toBe('<p>\n<div>'.length);
    pressTab(view);
    expect(text(view)).toBe('<p>\n<div></div>\n</p>');
    expect(cursor(view)).toBe('<p>\n<div></div>'.length);
  });

  it('回车接受补全同样:`a` 的 href → 正文 → 末尾', async () => {
    const view = await editor('a.html', '<p>a|</p>');
    await accept(view);
    expect(text(view)).toBe('<p><a href=""></a></p>');
    expect(cursor(view)).toBe('<p><a href="'.length);
    pressTab(view);
    expect(cursor(view)).toBe('<p><a href="">'.length);
    pressTab(view);
    expect(cursor(view)).toBe('<p><a href=""></a>'.length);
    expect(text(view)).toBe('<p><a href=""></a></p>');
  });

  it('展开结果没有跳转位(`hr` → `<hr>`)不补:光标在末尾', async () => {
    const view = await editor('a.html', '<p>hr|</p>');
    expandEmmetAbbreviation(view);
    expect(text(view)).toBe('<p><hr></p>');
    expect(cursor(view)).toBe('<p><hr>'.length);
  });
});

describe('多光标(VSCode expandEmmetAbbreviation 逐个选区展开)', () => {
  it('命令:两个光标前是同一缩写 → 两处都展开,两个光标各落在第一个跳转位;一次撤销还原两处', async () => {
    const doc = '<div>\nul>li|\nul>li|\n</div>';
    const view = await editor('a.html', doc);
    expect(expandEmmetAbbreviation(view)).toBe(true);
    const li = '<ul>\n  <li></li>\n</ul>';
    expect(text(view)).toBe(`<div>\n${li}\n${li}\n</div>`);
    const first = '<div>\n<ul>\n  <li>'.length;
    const second = `<div>\n${li}\n<ul>\n  <li>`.length;
    expect(cursors(view)).toEqual([
      [first, first],
      [second, second],
    ]);
    expect(cursor(view)).toBe(second);
    undo(view);
    expect(text(view)).toBe(doc.replaceAll('|', ''));
  });

  it('命令:各光标缩写不同、有的光标处不是有效位置 → 能展开的各自展开,无效处原样;只留最靠前那处的片段与光标', async () => {
    const view = await editor('a.html', 'p|\n<!-- x| -->\nspan.b|');
    expect(expandEmmetAbbreviation(view)).toBe(true);
    expect(text(view)).toBe('<p></p>\n<!-- x -->\n<span class="b"></span>');
    expect(cursors(view)).toEqual([[3, 3]]);
    // 最靠前那处是片段:Tab 跳到它的末尾
    pressTab(view);
    expect(cursor(view)).toBe('<p></p>'.length);
    expect(text(view)).toBe('<p></p>\n<!-- x -->\n<span class="b"></span>');
    undo(view);
    expect(text(view)).toBe('p\n<!-- x -->\nspan.b');
  });

  it('打开 triggerExpansionOnTab:多光标 Tab 各自展开;一处都展开不了照常缩进', async () => {
    useSettingsValuesStore.setState({ values: { [EMMET_TRIGGER_EXPANSION_ON_TAB.id]: true } });
    const view = await editor('a.css', 'a {\nm10|\np5|\n}');
    pressTab(view);
    expect(text(view)).toBe('a {\nmargin: 10px;\npadding: 5px;\n}');
    // 结果不同:只留最靠前那处的光标(在它末尾)
    expect(cursors(view)).toEqual([['a {\nmargin: 10px;'.length, 'a {\nmargin: 10px;'.length]]);
    const none = await editor('a.html', '<!-- p| -->\n<!-- q| -->');
    pressTab(none);
    expect(text(none)).toBe('  <!-- p -->\n  <!-- q -->');
  });

  it('回车接受补全:其余光标前同样的缩写一并展开,光标都留下', async () => {
    const view = await editor('index.html', '<body>\ndiv.a|\ndiv.a|\n</body>');
    await accept(view);
    expect(text(view)).toBe('<body>\n<div class="a"></div>\n<div class="a"></div>\n</body>');
    const a = '<body>\n<div class="a">'.length;
    const b = '<body>\n<div class="a"></div>\n<div class="a">'.length;
    expect(cursors(view)).toEqual([
      [a, a],
      [b, b],
    ]);
  });
});

// 第 210 轮 B 组 1:Emmet 项随输入每键重查(无 update / validFor),CodeMirror 把它置回 pending、等 activateOnTypingDelay(100ms)再查,
// 期间整个列表停用、回车换行而不接受。VSCode 输入时同步更新建议,回车始终接受。真实 codeEditorBasicSetup(编辑器同款补全配置)。
describe('列表开着时继续输入:列表不停用', () => {
  beforeEach(() => {
    // 补全列表 tooltip 定位用(jsdom 没有)
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  });
  async function typingEditor(fileName: string, marked: string): Promise<EditorView> {
    const view = await editor(fileName, marked);
    view.dispatch({ effects: StateEffect.appendConfig.of(codeEditorBasicSetup) });
    return view;
  }
  function typeKeys(view: EditorView, keys: string): void {
    for (const ch of keys) view.dispatch(view.state.replaceSelection(ch), { userEvent: 'input.type' });
  }
  const labels = (view: EditorView) => currentCompletions(view.state).map((c) => c.label);

  it('CSS `col` 列表开着再输入 `or`:每一键后列表同步可用(不 pending),选中 color,回车接受得 `color: `', async () => {
    const view = await typingEditor('a.css', 'a {\n  |\n}');
    typeKeys(view, 'col');
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'));
    for (const ch of 'or') {
      typeKeys(view, ch);
      expect(completionStatus(view.state)).toBe('active');
      expect(labels(view)).toContain('color');
    }
    expect(selectedCompletion(view.state)?.label).toBe('color');
    await vi.waitFor(() => expect(acceptCompletion(view)).toBe(true)); // 弹出后 75ms(interactionDelay)才接受
    expect(text(view)).toBe('a {\n  color: \n}');
  });

  it('HTML `ul` 列表开着再输入 `>l`:Emmet 项就地更新;html 补全源的重查在 10ms(VSCode quickSuggestionsDelay)内落定', async () => {
    const view = await typingEditor('index.html', '<body>\n|\n</body>');
    typeKeys(view, 'ul');
    await vi.waitFor(() => expect(labels(view)).toEqual(['ul']));
    typeKeys(view, '>l');
    await new Promise((r) => setTimeout(r, 40));
    expect(completionStatus(view.state)).toBe('active');
    expect(labels(view)).toEqual(['ul>l']);
    await vi.waitFor(() => expect(acceptCompletion(view)).toBe(true));
    expect(text(view)).toBe('<body>\n<ul>\n  <l></l>\n</ul>\n</body>');
  });

  it('输入成不再是缩写(CSS `color` 起整词是属性前缀)→ Emmet 项消失,其余项仍可用', async () => {
    const view = await typingEditor('a.css', 'a {\n  |\n}');
    typeKeys(view, 'col');
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'));
    typeKeys(view, 'orx');
    expect(completionStatus(view.state)).not.toBe('pending');
    expect(currentCompletions(view.state).some((c) => c.type === 'emmet')).toBe(false);
  });
});
