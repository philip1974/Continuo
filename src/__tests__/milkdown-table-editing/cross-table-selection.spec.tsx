// @vitest-environment jsdom
// 真实 Crepe(不 mock),与 MilkdownEditor 相同的序列化配置:文字选区跨表格边界(从表格外跨进表头 / 单元格、从格里跨出表格、
// 跨两张表、同表跨格)后删除 / 输入 / 粘贴 / 剪切 —— 删掉表格外被选中的文字与表格里被选中格的文字,行列结构与各格对齐不变,
// 保存后读回一致(第九十一轮审计 B 组)。见同目录 README.md。
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import type { Node as PmNode } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { configureMarkdownStyle } from '../../panels/Editor/milkdown-markdown-style';
import { configureMarkdownMath } from '../../panels/Editor/milkdown-math';
import { configureSourceBlocks, type MarkdownSourceBlocks } from '../../panels/Editor/milkdown-source-blocks';
import { markdownWritingKeys } from '../../panels/Editor/milkdown-writing-keys';
import { tableCellAlignmentSchema, tableHeaderAlignmentSchema } from '../../panels/Editor/milkdown-paste';

const editors: Crepe[] = [];

beforeAll(() => {
  const rect = (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = rect;
});

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

/** 与 MilkdownEditor 相同的配置(风格 + 原样写回 + 公式 + 写作按键 + 单元格对齐 schema)。 */
async function open(markdown: string): Promise<{ crepe: Crepe; view: EditorView; blocks: MarkdownSourceBlocks }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.ImageBlock]: false } });
  configureMarkdownStyle(crepe, markdown);
  const blocks = configureSourceBlocks(crepe, markdown);
  configureMarkdownMath(crepe);
  crepe.editor.use(markdownWritingKeys).use(tableCellAlignmentSchema).use(tableHeaderAlignmentSchema);
  editors.push(crepe);
  await crepe.create();
  return { crepe, view: crepe.editor.ctx.get<EditorView, 'editorView'>('editorView'), blocks };
}

/** 第 `nth` 处文字 `needle` 之后的位置。 */
function posAfter(view: EditorView, needle: string, nth = 0): number {
  const found: number[] = [];
  view.state.doc.descendants((node, p) => {
    if (!node.isText) return;
    for (let i = node.text!.indexOf(needle); i >= 0; i = node.text!.indexOf(needle, i + 1)) {
      found.push(p + i + needle.length);
    }
  });
  if (found[nth] === undefined) throw new Error(`找不到 ${needle}`);
  return found[nth]!;
}

/** 顶层各块:段落 → 文字;表格 → 各行各格文字。 */
type Block = string | string[][];
function blocksOf(doc: PmNode): Block[] {
  const out: Block[] = [];
  doc.forEach((node) => {
    if (node.type.name !== 'table') {
      out.push(node.textContent);
      return;
    }
    const rows: string[][] = [];
    node.forEach((row) => {
      const cells: string[] = [];
      row.forEach((cell) => cells.push(cell.textContent));
      rows.push(cells);
    });
    out.push(rows);
  });
  // 文档以表格结尾时 Crepe 在编辑后补的空段落(不写进 Markdown)不算
  if (out.length > 1 && out.at(-1) === '') out.pop();
  return out;
}

/** 各表各格的对齐(按表 / 行 / 列)。 */
function alignments(doc: PmNode): unknown[][][] {
  const out: unknown[][][] = [];
  doc.descendants((node) => {
    if (node.type.name !== 'table') return true;
    const rows: unknown[][] = [];
    node.forEach((row) => {
      const cells: unknown[] = [];
      row.forEach((cell) => cells.push(cell.attrs.alignment));
      rows.push(cells);
    });
    out.push(rows);
    return false;
  });
  return out;
}

/** 每张表合乎 schema,表头行全是表头格,各行格数相同且不为 0。 */
function expectTablesWellFormed(doc: PmNode): void {
  doc.descendants((node) => {
    if (node.type.name !== 'table') return true;
    expect(() => node.check()).not.toThrow();
    const width = node.firstChild!.childCount;
    expect(width).toBeGreaterThan(0);
    node.forEach((row, _o, i) => {
      expect(row.type.name).toBe(i === 0 ? 'table_header_row' : 'table_row');
      expect(row.childCount).toBe(width);
      row.forEach((cell) => expect(cell.type.name).toBe(i === 0 ? 'table_header' : 'table_cell'));
    });
    return false;
  });
}

function select(view: EditorView, from: number, to: number): void {
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
}

function pressKey(view: EditorView, key: string): void {
  view.dom.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/** 键入一个字符(ProseMirror 对跨块选区的 keypress 自己处理,经 handleTextInput)。 */
function typeChar(view: EditorView, ch: string): void {
  view.dom.dispatchEvent(
    new KeyboardEvent('keypress', { key: ch, charCode: ch.charCodeAt(0), bubbles: true, cancelable: true }),
  );
}

function paste(view: EditorView, data: Record<string, string>): void {
  const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  e.clipboardData = { files: [], types: Object.keys(data), getData: (t: string) => data[t] ?? '' };
  view.dom.focus(); // 真实粘贴 / 剪切时编辑区有焦点(无焦点不作用于文档,见 editor-clipboard)
  view.dom.dispatchEvent(e);
}

/** 剪切,返回写进剪贴板的内容。 */
function cut(view: EditorView): Record<string, string> {
  const written: Record<string, string> = {};
  const e = new Event('cut', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  e.clipboardData = {
    files: [],
    types: [],
    clearData: () => undefined,
    setData: (t: string, v: string) => (written[t] = v),
    getData: (t: string) => written[t] ?? '',
  };
  view.dom.focus();
  view.dom.dispatchEvent(e);
  return written;
}

/** 审计原文:表格前一段、表格、表格后一段。 */
const AUDIT = 'para mid\n\n| Name | Value |\n| ---- | ----- |\n| qq   | 1     |\n\ntail\n';
const ALIGNED = 'para mid\n\n| Name | Value |\n| :--- | ----: |\n| qq | 1 |\n\ntail\n';
const TWO = '| a | b |\n| - | - |\n| 1 | 2 |\n\nmid\n\n| c | d |\n| - | - |\n| 3 | 4 |\n';

interface Case {
  name: string;
  doc: string;
  range: (view: EditorView) => [number, number];
  /** 删除后各块。 */
  deleted: Block[];
  /** 删除后在光标处输入 `X` 的各块。 */
  typed: Block[];
  /** 剪切写进剪贴板的纯文本里应有的被选文字。 */
  cutText: RegExp;
}

const cases: Case[] = [
  {
    name: '表格前 → 表头(审计场景)',
    doc: AUDIT,
    range: (v) => [posAfter(v, 'para'), posAfter(v, 'Va')],
    deleted: ['para', [['', 'lue'], ['qq', '1']], 'tail'],
    typed: ['paraX', [['', 'lue'], ['qq', '1']], 'tail'],
    cutText: /mid[\s\S]*Name[\s\S]*Va/,
  },
  {
    name: '表格前 → 表头(列有对齐)',
    doc: ALIGNED,
    range: (v) => [posAfter(v, 'para'), posAfter(v, 'Na')],
    deleted: ['para', [['me', 'Value'], ['qq', '1']], 'tail'],
    typed: ['paraX', [['me', 'Value'], ['qq', '1']], 'tail'],
    cutText: /mid[\s\S]*Na/,
  },
  {
    name: '表头 → 表格后',
    doc: AUDIT,
    range: (v) => [posAfter(v, 'Na'), posAfter(v, 'ta')],
    deleted: ['para mid', [['Na', ''], ['', '']], 'il'],
    typed: ['para mid', [['NaX', ''], ['', '']], 'il'],
    cutText: /me[\s\S]*Value[\s\S]*qq[\s\S]*1[\s\S]*ta/,
  },
  {
    name: '数据格 → 表格后',
    doc: AUDIT,
    range: (v) => [posAfter(v, 'q'), posAfter(v, 'ta')],
    deleted: ['para mid', [['Name', 'Value'], ['q', '']], 'il'],
    typed: ['para mid', [['Name', 'Value'], ['qX', '']], 'il'],
    cutText: /q[\s\S]*1[\s\S]*ta/,
  },
  {
    name: '跨两张表',
    doc: TWO,
    range: (v) => [posAfter(v, '1'), posAfter(v, 'c')],
    deleted: [[['a', 'b'], ['1', '']], [['', 'd'], ['3', '4']]],
    typed: [[['a', 'b'], ['1X', '']], [['', 'd'], ['3', '4']]],
    cutText: /2[\s\S]*mid[\s\S]*c/,
  },
  {
    name: '同一张表跨格的文字选区',
    doc: AUDIT,
    range: (v) => [posAfter(v, 'Na'), posAfter(v, 'q')],
    deleted: ['para mid', [['Na', ''], ['q', '1']], 'tail'],
    typed: ['para mid', [['NaX', ''], ['q', '1']], 'tail'],
    cutText: /me[\s\S]*Value[\s\S]*q/,
  },
];

/** 编辑后:表格合乎结构、对齐不变、保存写得出且读回一致。 */
async function expectSavedConsistent(crepe: Crepe, view: EditorView, blocks: MarkdownSourceBlocks, before: unknown[][][]) {
  expectTablesWellFormed(view.state.doc);
  expect(alignments(view.state.doc)).toEqual(before);
  const saved = crepe.getMarkdown();
  expect(blocks.lossy()).toBe(false);
  const reopened = await open(saved);
  expect(blocksOf(reopened.view.state.doc)).toEqual(blocksOf(view.state.doc));
  expect(alignments(reopened.view.state.doc)).toEqual(before);
}

describe('文字选区跨表格边界:删除 / 输入 / 粘贴 / 剪切保留行列结构与对齐(第九十一轮 B)', () => {
  for (const c of cases) {
    describe(c.name, () => {
      it('Backspace / Delete → 删掉表格外被选文字与被选格里的文字,行列与对齐不变;保存读回一致', async () => {
        for (const key of ['Backspace', 'Delete']) {
          const { crepe, view, blocks } = await open(c.doc);
          const before = alignments(view.state.doc);
          const [from, to] = c.range(view);
          select(view, from, to);
          pressKey(view, key);
          expect(blocksOf(view.state.doc), key).toEqual(c.deleted);
          expect(view.state.selection.empty).toBe(true);
          expect(view.state.selection.from).toBe(from);
          await expectSavedConsistent(crepe, view, blocks, before);
        }
      });

      it('输入一个字符 → 替换选区,落在选区起点(格里 / 格外)', async () => {
        const { crepe, view, blocks } = await open(c.doc);
        const before = alignments(view.state.doc);
        const [from, to] = c.range(view);
        select(view, from, to);
        typeChar(view, 'X');
        expect(blocksOf(view.state.doc)).toEqual(c.typed);
        await expectSavedConsistent(crepe, view, blocks, before);
      });

      it('粘贴 → 先删掉选区再在起点粘贴', async () => {
        const { crepe, view, blocks } = await open(c.doc);
        const before = alignments(view.state.doc);
        const [from, to] = c.range(view);
        select(view, from, to);
        paste(view, { 'text/plain': 'X' });
        expect(blocksOf(view.state.doc)).toEqual(c.typed);
        await expectSavedConsistent(crepe, view, blocks, before);
      });

      it('剪切 → 被选内容进剪贴板,文档同删除', async () => {
        const { crepe, view, blocks } = await open(c.doc);
        const before = alignments(view.state.doc);
        const [from, to] = c.range(view);
        select(view, from, to);
        const written = cut(view);
        expect(written['text/plain']).toMatch(c.cutText);
        expect(blocksOf(view.state.doc)).toEqual(c.deleted);
        await expectSavedConsistent(crepe, view, blocks, before);
      });
    });
  }

  it('审计场景:Backspace 后保存写出原表的分隔行(不改成 `:--`)、不报告写不出;之后粘贴不抛错', async () => {
    const { crepe, view, blocks } = await open(AUDIT);
    select(view, posAfter(view, 'para'), posAfter(view, 'Va'));
    pressKey(view, 'Backspace');
    const saved = crepe.getMarkdown();
    expect(blocks.lossy()).toBe(false);
    expect(saved).toMatch(/^para\n\n\|[^\n]*\| lue +\|\n\| -+ \| -+ \|\n\| qq +\| 1 +\|\n\ntail\n$/);
    // 光标进表头格后再粘贴(此前:Called contentMatchAt on a node with invalid content)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, posAfter(view, 'lue'))));
    expect(() => paste(view, { 'text/plain': 'Z' })).not.toThrow();
    expect(() => paste(view, { 'text/plain': '| p | q |\n| - | - |\n| 1 | 2 |' })).not.toThrow();
    expectTablesWellFormed(view.state.doc);
  });

  it('选区跨整张表(两端都在表格外)照常删掉整张表', async () => {
    const { crepe, view, blocks } = await open(AUDIT);
    select(view, posAfter(view, 'para'), posAfter(view, 'ta'));
    pressKey(view, 'Backspace');
    expect(blocksOf(view.state.doc)).toEqual(['parail']);
    expect(crepe.getMarkdown()).toBe('parail\n');
    expect(blocks.lossy()).toBe(false);
  });

  it('兜底:未经上述入口的跨表格删除(如拖动移走选区)不产生空表头行等坏表格 —— 该事务不生效', async () => {
    const { view } = await open(AUDIT);
    const before = view.state.doc;
    select(view, posAfter(view, 'para'), posAfter(view, 'Va'));
    view.dispatch(view.state.tr.deleteSelection());
    expectTablesWellFormed(view.state.doc);
    expect(view.state.doc.eq(before)).toBe(true);
  });

  it('新建 / 补出的单元格默认无对齐(写成 `---`,不是 `:--`)', async () => {
    const { view } = await open(AUDIT);
    const { schema } = view.state;
    expect(schema.nodes.table_cell!.createAndFill()!.attrs.alignment).toBeNull();
    expect(schema.nodes.table_header!.createAndFill()!.attrs.alignment).toBeNull();
  });
});
