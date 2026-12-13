// @vitest-environment jsdom
// 真实 Crepe(jsdom,打过构建期补丁的产物):输入 `---` / `*** ` / `___ ` 转成分隔线后,光标停在分隔线后的空段(第一百六十一轮
// 审计 B 组 1)。上游 @milkdown/preset-commonmark insertHrInputRule 替换后不安放光标:落进下一块开头(接着打字改了下一块)或
// 文末成节点选区(接着打字吞掉分隔线)。补丁见 scripts/vite-milkdown-link-href.ts,见同目录 README.md。
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { patchHrInputRule } from '../../../scripts/vite-milkdown-link-href';
import { closeAll, key, open, posOf, setSel, typeText, type Opened } from './harness';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

afterEach(closeAll);

const HR = '(?:---|\\*\\*\\*|___)';

function cursorAfterHr(o: Opened): void {
  const { selection } = o.view.state;
  expect(selection.empty, '应为光标(非节点选区)').toBe(true);
  const { $from } = selection;
  expect($from.parent.type.name).toBe('paragraph');
  expect($from.parent.content.size).toBe(0);
  expect(o.view.state.doc.resolve($from.before()).nodeBefore?.type.name).toBe('hr');
}

async function typeHrAfter(doc: string, word: string, rule: string): Promise<Opened> {
  const o = await open(doc);
  setSel(o.view, posOf(o.view, word, true));
  key(o.view, 'Enter');
  typeText(o.view, rule);
  return o;
}

describe('输入规则转分隔线后光标在其后的空段(第一百六十一轮 B 组 1)', () => {
  it.each(['---', '*** ', '___ '])('`%s`:下一块是段落 → 接着打字进新空段,不改下一段', async (rule) => {
    const o = await typeHrAfter('First.\n\nSecond.\n', 'First.', rule);
    cursorAfterHr(o);
    typeText(o.view, 'Q');
    expect(o.crepe.getMarkdown()).toMatch(new RegExp(`^First\\.\\n\\n${HR}\\n\\nQ\\n\\nSecond\\.\\n$`));
  });

  it('下一块是标题 → 标题不被改', async () => {
    const o = await typeHrAfter('First.\n\n# Head\n', 'First.', '---');
    cursorAfterHr(o);
    typeText(o.view, 'Q');
    expect(o.crepe.getMarkdown()).toMatch(new RegExp(`^First\\.\\n\\n${HR}\\n\\nQ\\n\\n# Head\\n$`));
  });

  it('文末 → 新建空段,打字不吞掉分隔线', async () => {
    const o = await typeHrAfter('First.\n', 'First.', '---');
    cursorAfterHr(o);
    typeText(o.view, 'Q');
    expect(o.crepe.getMarkdown()).toMatch(new RegExp(`^First\\.\\n\\n${HR}\\n\\nQ\\n$`));
  });

  it('`---` 后再打空格 → 空格进新空段,不进下一段', async () => {
    const o = await typeHrAfter('First.\n\nSecond.\n', 'First.', '--- ');
    typeText(o.view, 'Q');
    const out = o.crepe.getMarkdown();
    expect(out).toMatch(/\n\nSecond\.\n$/);
    expect(out).not.toMatch(/QSecond/);
  });

  it('引用里 → 新空段仍在引用里', async () => {
    const o = await typeHrAfter('> q1\n\nnext\n', 'q1', '---');
    cursorAfterHr(o);
    expect(o.view.state.selection.$from.node(-1).type.name).toBe('blockquote');
    typeText(o.view, 'Q');
    const out = o.crepe.getMarkdown();
    expect(out).toMatch(new RegExp(`^> q1\\n>\\n> ${HR}\\n>\\n> Q\\n\\nnext\\n$`));
  });

  it('段首输入(段里还有文字)→ 光标在分隔线后那段原文字的开头,不另建空段', async () => {
    const o = await open('First.\n\nrest\n\nSecond.\n');
    setSel(o.view, posOf(o.view, 'rest'));
    const before = o.view.state.doc.childCount;
    typeText(o.view, '---');
    const { $from } = o.view.state.selection;
    expect($from.parent.textContent).toBe('rest');
    expect($from.parentOffset).toBe(0);
    expect(o.view.state.doc.resolve($from.before()).nodeBefore?.type.name).toBe('hr');
    expect(o.view.state.doc.childCount).toBe(before + 1);
    typeText(o.view, 'Q');
    expect(o.crepe.getMarkdown()).toMatch(new RegExp(`^First\\.\\n\\n${HR}\\n\\nQrest\\n\\nSecond\\.\\n$`));
  });

  // 第一百六十二轮 A1 #2:下一块是标题等非段落文本块时也一样,光标在该块开头,不另建空段
  it.each([
    ['标题', 'First.\n\n# Head\n\nSecond.\n', 'Head', 'heading', `^First\\.\\n\\n${HR}\\n\\n# QHead\\n\\nSecond\\.\\n$`],
    ['引用里的标题', '> q1\n>\n> ## Head\n', 'Head', 'heading', `^> q1\\n>\\n> ${HR}\\n>\\n> ## QHead\\n$`],
    ['列表项里的段落', '- a\n- rest\n', 'rest', 'paragraph', `^([-*+]) a\\n\\1 ${HR}\\n {2}Qrest\\n$`],
  ])('%s开头输入 `---` → 光标在该块开头,不另建空段', async (_label, doc, word, type, want) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, word));
    typeText(o.view, '---');
    const { $from } = o.view.state.selection;
    // 光标在原块开头、紧挨分隔线(之间没有多建的空段)。列表项里分隔线前的空段是 list_item 内容规则(首个子块须是段落)补的,上游即如此
    expect($from.parent.type.name, o.view.state.doc.toString()).toBe(type);
    expect($from.parent.textContent).toBe(word);
    expect($from.parentOffset).toBe(0);
    expect(o.view.state.doc.resolve($from.before()).nodeBefore?.type.name).toBe('hr');
    typeText(o.view, 'Q');
    expect(o.crepe.getMarkdown()).toMatch(new RegExp(want));
  });

  // 第一百六十二轮 A1 #3:分隔线放不进当前位置(表格单元格)→ 输入规则不匹配,字符照常输入
  it('表格单元格里输入 `---` → 三个 `-` 都照常输入,不吞字', async () => {
    const o = await open('| a | b |\n| --- | --- |\n| x | y |\n');
    setSel(o.view, posOf(o.view, 'x'));
    typeText(o.view, '---');
    const cell = o.view.state.selection.$from.parent;
    expect(cell.textContent, o.view.state.doc.toString()).toBe('---x');
    expect(o.view.state.selection.$from.parentOffset).toBe(3);
    expect(o.crepe.getMarkdown()).toContain('---x');
  });

  it('列表项里(项内回车新建的项)→ 分隔线与新空段都在该项里,不改下一项', async () => {
    const o = await open('- a\n- c\n');
    setSel(o.view, posOf(o.view, 'a', true));
    key(o.view, 'Enter');
    typeText(o.view, '---');
    cursorAfterHr(o);
    expect(o.view.state.selection.$from.node(-1).type.name).toBe('list_item');
    typeText(o.view, 'Q');
    const out = o.crepe.getMarkdown();
    // 项首是分隔线时 remark 换用另一个列表符号(避免 `- ---` 歧义,既有序列化规则)
    expect(out).toMatch(new RegExp(`^([-*+]) a\\n\\1 ${HR}\\n {2}Q\\n\\1 c\\n$`));
  });

  it('转换后紧接着退格 → 撤销输入规则,回到 `---` 文字(新建的空段一并撤掉)', async () => {
    const o = await typeHrAfter('First.\n\nSecond.\n', 'First.', '---');
    key(o.view, 'Backspace');
    expect(o.crepe.getMarkdown()).toBe('First.\n\n\\---\n\nSecond.\n');
  });

  it('分隔线后本就有空段 → 用它,不再多建', async () => {
    const o = await open('First.\n\nSecond.\n');
    setSel(o.view, posOf(o.view, 'First.', true));
    key(o.view, 'Enter');
    key(o.view, 'Enter');
    setSel(o.view, posOf(o.view, 'First.', true) + 2);
    const before = o.view.state.doc.childCount;
    typeText(o.view, '---');
    cursorAfterHr(o);
    expect(o.view.state.doc.childCount).toBe(before);
  });
});

describe('补丁本身', () => {
  const ROOT = path.resolve(__dirname, '../../..');
  const kit = realpathSync(path.join(realpathSync(path.join(ROOT, 'node_modules/@milkdown/crepe')), '..', 'kit'));
  const presetFile = path.join(realpathSync(path.join(kit, '..', 'preset-commonmark')), 'lib/index.js');

  it('上游 insertHrInputRule 替换后不安放光标;补丁后光标放进分隔线后的空段', () => {
    const preset = readFileSync(presetFile, 'utf-8');
    expect(preset).toContain('if (match[0]) tr.replaceWith(start - 1, end, hrSchema.type(ctx).create());');
    const patched = patchHrInputRule(preset);
    expect(patched).not.toContain('if (match[0]) tr.replaceWith(start - 1, end, hrSchema.type(ctx).create());');
    expect(patched).toContain('tr.setSelection(TextSelection.create(tr.doc, after + 1));');
  });

  it('锚点对不上(上游改了实现)时直接报错', () => {
    expect(() => patchHrInputRule('var unrelated=1;')).toThrow(/insertHrInputRule/);
  });
});
