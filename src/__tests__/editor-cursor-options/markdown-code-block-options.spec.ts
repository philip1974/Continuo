// @vitest-environment jsdom
// BDD: editor-cursor-options / editor-indentation / editor-mouse-multicursor —— Markdown 编辑模式代码块(Crepe 自建 CodeMirror)的光标
// 样式 / 宽度 / 闪烁、缩进(indentUnit / tabSize)与鼠标多光标修饰键同代码编辑器,设置变化即时作用于已挂载的代码块(第 266 轮 B 组)。
// 真实 Crepe(不 mock)。见 editor-cursor-options/README.md。
import { afterEach, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { EditorView, getDrawSelectionConfig } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { indentUnit } from '@codemirror/language';
import { indentMore, insertNewlineAndIndent } from '@codemirror/commands';
import type { EditorView as PmView } from '@milkdown/kit/prose/view';
import { markdownCodeBlockTheme } from '@/panels/Editor/code-editor-theme';
import { configureCodeBlockOptions, type CodeBlockEditorOptions } from '@/panels/Editor/milkdown-code-block-options';

const editors: Crepe[] = [];

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

const options = (o: { tabSize?: number; insertSpaces?: boolean; width?: number; blinking?: 'blink' | 'solid' } = {}): CodeBlockEditorOptions => ({
  cursor: { style: 'line', width: o.width ?? 0, blinking: o.blinking ?? 'blink' },
  indent: { tabSize: o.tabSize ?? 4, insertSpaces: o.insertSpaces ?? true },
});

async function tick(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
}

async function open(markdown: string, initial: CodeBlockEditorOptions) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  // 与 MilkdownEditor 相同:主题走 CodeMirror 特性配置,选项经 configureCodeBlockOptions
  const crepe = new Crepe({
    root,
    defaultValue: markdown,
    features: { [Crepe.Feature.ImageBlock]: false },
    featureConfigs: { [Crepe.Feature.CodeMirror]: { theme: markdownCodeBlockTheme } },
  });
  let current = initial;
  const update = configureCodeBlockOptions(crepe, () => current);
  editors.push(crepe);
  await crepe.create();
  await tick();
  return {
    root,
    crepe,
    set(next: CodeBlockEditorOptions) {
      current = next;
      update(next);
    },
  };
}

function codeBlocks(root: HTMLElement): EditorView[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.milkdown-code-block .cm-editor')).map((el) => {
    const view = EditorView.findFromDOM(el);
    if (!view) throw new Error('代码块没有 CodeMirror');
    return view;
  });
}

function cssText(): string {
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) for (const rule of Array.from(sheet.cssRules)) out.push(rule.cssText);
  return out.join('\n');
}

/** 单击是否添加选区(CodeMirror 取 clickAddsSelectionRange 第一项;无则 mac ⌘ / 其它 Ctrl)。 */
function addsRange(view: EditorView, e: MouseEvent): boolean {
  const facet = view.state.facet(EditorView.clickAddsSelectionRange);
  return facet.length > 0 ? facet[0]!(e) : navigator.platform.startsWith('Mac') ? e.metaKey : e.ctrlKey;
}
function startsColumnSelect(view: EditorView, e: MouseEvent): boolean {
  return view.state.facet(EditorView.mouseSelectionStyle).some((style) => style(view, e) !== null);
}
const mouse = (init: MouseEventInit): MouseEvent => new MouseEvent('mousedown', { button: 0, ...init });

const DOC = 'Intro\n\n```js\nif (a) {\n```\n';

describe('Markdown 代码块:缩进与光标跟随设置', () => {
  it('insertSpaces=false、tabSize=8:Enter 后 Tab 插入制表符,tab 宽 8;cursorWidth 5 → 5px 竖线;solid 不闪烁', async () => {
    const { root } = await open(DOC, options({ tabSize: 8, insertSpaces: false, width: 5, blinking: 'solid' }));
    const [cm] = codeBlocks(root);
    expect(cm).toBeDefined();
    const view = cm!;
    expect(view.state.tabSize).toBe(8);
    expect(view.state.facet(indentUnit)).toBe('\t');
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length) });
    insertNewlineAndIndent(view);
    indentMore(view);
    expect(view.state.doc.line(2).text.startsWith('\t')).toBe(true);
    expect(view.state.doc.line(2).text).not.toContain(' ');
    expect(getDrawSelectionConfig(view.state).cursorBlinkRate).toBe(0);
    expect(cssText()).toContain('min(5px,1ch)');
  });

  it('设置变化即时作用于已挂载的代码块(文档与撤销历史不丢),之后新建的代码块同样按新设置', async () => {
    const md = await open(DOC, options());
    const [view] = codeBlocks(md.root);
    expect(view!.state.facet(indentUnit)).toBe('    ');
    expect(view!.state.tabSize).toBe(4);
    view!.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
    md.set(options({ tabSize: 2, insertSpaces: false, width: 3 }));
    await tick();
    expect(view!.state.tabSize).toBe(2);
    expect(view!.state.facet(indentUnit)).toBe('\t');
    expect(view!.state.doc.toString()).toBe('xif (a) {');
    expect(cssText()).toContain('min(3px,1ch)');
    // 新代码块(插在文末)
    const pm = md.crepe.editor.ctx.get<PmView, 'editorView'>('editorView');
    const codeBlock = pm.state.schema.nodes['code_block']!;
    pm.dispatch(pm.state.tr.insert(pm.state.doc.content.size, codeBlock.create({ language: '' }, pm.state.schema.text('b'))));
    await tick();
    const blocks = codeBlocks(md.root);
    expect(blocks).toHaveLength(2);
    expect(blocks[1]!.state.tabSize).toBe(2);
    expect(blocks[1]!.state.facet(indentUnit)).toBe('\t');
  });
});

describe('Markdown 代码块:鼠标多光标修饰键同代码编辑器(VSCode multiCursorModifier = alt)', () => {
  it('⌥ 单击添加光标、⌘ / Ctrl 单击不添加;⌥ 单击不是列选择,⇧⌥ 拖动才是', async () => {
    const { root } = await open(DOC, options());
    const [view] = codeBlocks(root);
    expect(addsRange(view!, mouse({ altKey: true }))).toBe(true);
    expect(addsRange(view!, mouse({ metaKey: true }))).toBe(false);
    expect(addsRange(view!, mouse({ ctrlKey: true }))).toBe(false);
    expect(startsColumnSelect(view!, mouse({ altKey: true }))).toBe(false);
    expect(startsColumnSelect(view!, mouse({ altKey: true, shiftKey: true }))).toBe(true);
    // 无按住 ⌥ 的十字光标(CodeMirror crosshairCursor 的 contentAttributes)
    expect(view!.contentDOM.style.cursor).not.toBe('crosshair');
  });
});
