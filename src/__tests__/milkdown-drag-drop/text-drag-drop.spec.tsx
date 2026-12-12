// @vitest-environment jsdom
// BDD: milkdown-drag-drop —— Markdown 编辑视图(真实 Crepe,经 MilkdownEditor 挂载)里拖动选中文字插在放下处,整块拖动仍按块间指示线。
// 见同目录 README.md。jsdom 没有布局:放下处由 posAtCoords 桩给出(ProseMirror 默认 drop 用它),指示线的块间候选全在 (0, 0)。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Crepe as CrepeType } from '@milkdown/crepe';
import { dropIndicatorState } from '@milkdown/kit/plugin/cursor';
import { NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { EditorView as CmView } from '@codemirror/view';

const mocks = vi.hoisted(() => ({ instances: [] as CrepeType[] }));
vi.mock('@milkdown/crepe', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@milkdown/crepe')>();
  class RecordingCrepe extends mod.Crepe {
    constructor(...args: ConstructorParameters<typeof mod.Crepe>) {
      super(...args);
      mocks.instances.push(this);
    }
  }
  return { ...mod, Crepe: RecordingCrepe };
});
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

import { MilkdownEditor } from '@/panels/Editor/MilkdownEditor';

const MD = 'First para with **bold** word.\n\nSecond para here.\n\n- item one\n- item two\n';

beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  // jsdom 没有 DragEvent(Crepe 上传器的 handleDrop 判 instanceof)
  globalThis.DragEvent ??= class extends MouseEvent {} as typeof DragEvent;
});

afterEach(() => {
  cleanup();
  mocks.instances.length = 0;
});

async function flush(ms = 0): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mountAt(index: number, markdown = MD): Promise<{ crepe: CrepeType; view: EditorView }> {
  for (let i = 0; i < 100; i++) {
    const crepe = mocks.instances[index];
    try {
      const view = crepe?.editor.ctx.get<EditorView, 'editorView'>('editorView');
      if (crepe && view?.state) {
        await flush();
        expect(crepe.getMarkdown()).toBe(markdown);
        return { crepe, view };
      }
    } catch {
      /* 尚未就绪 */
    }
    await flush(10);
  }
  throw new Error('Crepe 未挂载');
}

async function mountOne(): Promise<{ crepe: CrepeType; view: EditorView }> {
  render(<MilkdownEditor tabId="/w/a.md" fileName="/w/a.md" defaultValue={MD} />);
  return mountAt(0);
}

function range(view: EditorView, needle: string): { from: number; to: number } {
  let found: { from: number; to: number } | null = null;
  view.state.doc.descendants((node, p) => {
    if (!found && node.isText && node.text!.includes(needle)) {
      const from = p + node.text!.indexOf(needle);
      found = { from, to: from + needle.length };
    }
  });
  if (!found) throw new Error(`找不到 ${needle}`);
  return found;
}

function blockPos(view: EditorView, text: string): number {
  let pos = -1;
  view.state.doc.forEach((node, offset) => {
    if (pos < 0 && node.textContent === text) pos = offset;
  });
  if (pos < 0) throw new Error(`找不到块 ${text}`);
  return pos;
}

type Dragging = { slice: ReturnType<EditorView['state']['selection']['content']>; move: boolean; node?: NodeSelection };

/** 编辑器里开始拖动:选中文字(ProseMirror dragstart 的 view.dragging,无 node)。 */
function startTextDrag(view: EditorView, needle: string): void {
  const { from, to } = range(view, needle);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
  (view as unknown as { dragging: Dragging }).dragging = { slice: view.state.selection.content(), move: true };
}

/** 块手柄拖动整块(@milkdown/plugin-block:view.dragging 带被拖块的 NodeSelection)。 */
function startBlockDrag(view: EditorView, text: string): void {
  const node = NodeSelection.create(view.state.doc, blockPos(view, text));
  (view as unknown as { dragging: Dragging }).dragging = { slice: node.content(), move: true, node };
}

function dragEvent(type: string, x: number, data: Record<string, string> = {}): Event {
  const e = new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 1 });
  Object.defineProperty(e, 'dataTransfer', {
    value: { types: Object.keys(data), files: [], getData: (t: string) => data[t] ?? '', dropEffect: 'move' },
  });
  return e;
}

/** 在 pos 处放下(posAtCoords 桩 = 放下处)。 */
async function dropAt(view: EditorView, pos: number, data?: Record<string, string>): Promise<Event> {
  view.posAtCoords = () => ({ pos, inside: -1, affinity: 0 });
  const e = dragEvent('drop', 7, data);
  await act(async () => {
    view.dom.dispatchEvent(e);
  });
  return e;
}

/** 拖到某处时是否显示块间指示线(dropIndicatorState 非空 = 显示)。x 每次不同:上游按坐标缓存。 */
async function indicatorShownOnDragover(crepe: CrepeType, view: EditorView, x: number): Promise<boolean> {
  await act(async () => {
    view.dom.dispatchEvent(dragEvent('dragover', x));
  });
  return crepe.editor.ctx.get(dropIndicatorState.key) !== null;
}

describe('拖动选中文字:插在放下处(ProseMirror 默认落点),不跳到块与块之间', () => {
  it('选中段落里的粗体词拖到另一段文字中间:插在放下处,原处删除,列表仍紧凑', async () => {
    const { crepe, view } = await mountOne();
    startTextDrag(view, 'bold');
    const e = await dropAt(view, range(view, 'here').to);
    expect(e.defaultPrevented).toBe(true);
    expect(crepe.getMarkdown()).toBe('First para with  word.\n\nSecond para here**bold**.\n\n- item one\n- item two\n');
  });

  it('拖到列表项文字里:插进该项,不新开列表项、不把列表变松散', async () => {
    const { crepe, view } = await mountOne();
    startTextDrag(view, 'bold');
    await dropAt(view, range(view, 'item').to);
    expect(crepe.getMarkdown()).toBe('First para with  word.\n\nSecond para here.\n\n- item**bold** one\n- item two\n');
  });

  it('一次撤销还原拖放前的文档', async () => {
    const { crepe, view } = await mountOne();
    startTextDrag(view, 'bold');
    await dropAt(view, range(view, 'here').to);
    const { undo } = await import('@milkdown/kit/prose/history');
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(crepe.getMarkdown()).toBe(MD);
  });

  it('拖动文字经过编辑器时不显示块间指示线(落点不在块与块之间,不画误导的线)', async () => {
    const { crepe, view } = await mountOne();
    startTextDrag(view, 'bold');
    expect(await indicatorShownOnDragover(crepe, view, 11)).toBe(false);
  });

  it('从别的编辑器(另一个组的 Markdown 编辑视图)拖来的文字:同样插在放下处', async () => {
    render(
      <>
        <MilkdownEditor tabId="/w/a.md" fileName="/w/a.md" defaultValue={MD} />
        <MilkdownEditor tabId="/w/b.md" fileName="/w/b.md" defaultValue={MD} />
      </>,
    );
    const a = await mountAt(0);
    const b = await mountAt(1);
    startTextDrag(a.view, 'bold');
    expect(await indicatorShownOnDragover(b.crepe, b.view, 12)).toBe(false);
    await dropAt(b.view, range(b.view, 'here').to, { 'text/html': '<strong>bold</strong>', 'text/plain': 'bold' });
    expect(b.crepe.getMarkdown()).toBe('First para with **bold** word.\n\nSecond para here**bold**.\n\n- item one\n- item two\n');
  });
});

describe('拖动选中文字落在被拖选区上(同代码编辑器 / VSCode _onEditorMouseDrop)', () => {
  /** 在 pos 处放下;copy = 按住复制修饰键(mac ⌥,其它 Ctrl)。 */
  async function dropSelf(view: EditorView, pos: number, copy: boolean): Promise<Event> {
    view.posAtCoords = () => ({ pos, inside: -1, affinity: 0 });
    const mac = /Mac/.test(navigator.platform);
    const e = dragEvent('drop', 7);
    Object.defineProperty(e, mac ? 'altKey' : 'ctrlKey', { value: copy });
    await act(async () => {
      view.dom.dispatchEvent(e);
    });
    return e;
  }

  it('⌥ / Ctrl 复制放到选区中间:不执行,文档与选区不变', async () => {
    const { crepe, view } = await mountOne();
    startTextDrag(view, 'bold');
    const { from, to } = range(view, 'bold');
    const e = await dropSelf(view, from + 2, true);
    expect(e.defaultPrevented).toBe(true);
    expect(crepe.getMarkdown()).toBe(MD);
    expect([view.state.selection.from, view.state.selection.to]).toEqual([from, to]);
  });

  it('移动放到选区中间:不产生事务(没有多出的撤销步),选区不变', async () => {
    const { crepe, view } = await mountOne();
    const { from, to } = range(view, 'bold');
    startTextDrag(view, 'bold');
    const { undoDepth } = await import('@milkdown/kit/prose/history');
    const before = view.state;
    const depth = undoDepth(before);
    const e = await dropSelf(view, from + 2, false);
    expect(e.defaultPrevented).toBe(true);
    expect(view.state).toBe(before);
    expect(crepe.getMarkdown()).toBe(MD);
    expect(undoDepth(view.state)).toBe(depth);
    expect([view.state.selection.from, view.state.selection.to]).toEqual([from, to]);
  });

  it('⌥ / Ctrl 复制放到选区尾边:照常复制到选区旁', async () => {
    const { crepe, view } = await mountOne();
    startTextDrag(view, 'bold');
    await dropSelf(view, range(view, 'bold').to, true);
    expect(crepe.getMarkdown()).toBe('First para with **boldbold** word.\n\nSecond para here.\n\n- item one\n- item two\n');
  });

  it('⌥ / Ctrl 复制放到选区外:照常复制到放下处', async () => {
    const { crepe, view } = await mountOne();
    startTextDrag(view, 'bold');
    await dropSelf(view, range(view, 'here').to, true);
    expect(crepe.getMarkdown()).toBe('First para with **bold** word.\n\nSecond para here**bold**.\n\n- item one\n- item two\n');
  });
});

describe('拖动选中文字落在代码块里(drop 由代码块内嵌 CodeMirror 接收):规则同上', () => {
  const CODE = 'Alpha para.\n\n```\ncode\n```\n\nOmega para.\n';

  async function mountCode(): Promise<{ crepe: CrepeType; view: EditorView; cm: CmView }> {
    render(<MilkdownEditor tabId="/w/c.md" fileName="/w/c.md" defaultValue={CODE} />);
    const { crepe, view } = await mountAt(0, CODE);
    for (let i = 0; i < 100; i++) {
      const el = view.dom.querySelector<HTMLElement>('.milkdown-code-block .cm-editor');
      const cm = el && CmView.findFromDOM(el);
      if (cm) return { crepe, view, cm };
      await flush(10);
    }
    throw new Error('代码块没有 CodeMirror');
  }

  /** 在代码块 offset 处放下(CodeMirror posAtCoords 桩);text/plain 同 ProseMirror dragstart 写入的 Markdown 源码。 */
  async function dropInCode(cm: CmView, offset: number, copy: boolean, text: string): Promise<Event> {
    cm.posAtCoords = (() => offset) as CmView['posAtCoords'];
    const e = dragEvent('drop', 7, { Text: text, 'text/plain': text });
    Object.defineProperty(e, /Mac/.test(navigator.platform) ? 'altKey' : 'ctrlKey', { value: copy });
    await act(async () => {
      cm.contentDOM.dispatchEvent(e);
    });
    return e;
  }

  it.each([
    ['移动', false],
    ['⌥ / Ctrl 复制', true],
  ])('选区跨过代码块(段首 ⇧⌘↓ 选到文末)拖到代码块中间(%s):不执行,文档 / 代码块 / 撤销栈不变', async (_name, copy) => {
    const { crepe, view, cm } = await mountCode();
    const from = range(view, 'Alpha').from;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, view.state.doc.content.size - 1)));
    (view as unknown as { dragging: Dragging }).dragging = { slice: view.state.selection.content(), move: true };
    const { undoDepth } = await import('@milkdown/kit/prose/history');
    const depth = undoDepth(view.state);
    const e = await dropInCode(cm, 2, copy, CODE);
    expect(e.defaultPrevented).toBe(true);
    expect(cm.state.doc.toString()).toBe('code');
    expect(crepe.getMarkdown()).toBe(CODE);
    expect(undoDepth(view.state)).toBe(depth);
  });

  it('本视图选中文字不按 ⌥ 拖进代码块:移动(原处删除),插入纯文字并选中;一次撤销还原', async () => {
    const { crepe, view, cm } = await mountCode();
    startTextDrag(view, 'para');
    await dropInCode(cm, 2, false, 'para');
    expect(crepe.getMarkdown()).toBe('Alpha .\n\n```\ncoparade\n```\n\nOmega para.\n');
    expect(cm.state.doc.toString()).toBe('coparade');
    const at = range(view, 'coparade').from + 2;
    expect([view.state.selection.from, view.state.selection.to]).toEqual([at, at + 4]);
    const { undo } = await import('@milkdown/kit/prose/history');
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(crepe.getMarkdown()).toBe(CODE);
  });

  it('⌥ / Ctrl 拖进代码块:复制;带格式的文字插入纯文字(不是 Markdown 源码)', async () => {
    const MARKED = 'A **bold** b.\n\n```\ncode\n```\n';
    render(<MilkdownEditor tabId="/w/k.md" fileName="/w/k.md" defaultValue={MARKED} />);
    const { crepe, view } = await mountAt(0, MARKED);
    const el = view.dom.querySelector<HTMLElement>('.milkdown-code-block .cm-editor');
    const cm = CmView.findFromDOM(el!)!;
    startTextDrag(view, 'bold');
    await dropInCode(cm, 4, true, '**bold**');
    expect(crepe.getMarkdown()).toBe('A **bold** b.\n\n```\ncodebold\n```\n');
  });

  /** 选中 [from, to] 并开始拖动(同 ProseMirror dragstart:view.dragging = 选区切片,无 node)。 */
  function startRangeDrag(view: EditorView, from: number, to: number): void {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
    (view as unknown as { dragging: Dragging }).dragging = { slice: view.state.selection.content(), move: true };
  }

  it('选区起点在段落、终点在代码块里,不按 ⌥ 拖到代码块内选区之后:同 ProseMirror 默认结构化插入,代码块保留、段落不含换行', async () => {
    const { crepe, view, cm } = await mountCode();
    startRangeDrag(view, range(view, 'para.').from, range(view, 'code').from + 2);
    await dropInCode(cm, 3, false, 'para.\n\n```\nco\n```');
    expect(crepe.getMarkdown()).toBe('Alpha dpara.\n\n```\ncoe\n```\n\nOmega para.\n');
    const types: string[] = [];
    view.state.doc.forEach((n) => types.push(`${n.type.name}:${n.textContent}`));
    expect(types).toEqual(['paragraph:Alpha dpara.', 'code_block:coe', 'paragraph:Omega para.']);
    const at = range(view, 'dpara.').from + 1;
    expect([view.state.selection.from, view.state.selection.to]).toEqual([at, range(view, 'coe').from + 2]);
    const { undo } = await import('@milkdown/kit/prose/history');
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(crepe.getMarkdown()).toBe(CODE);
  });

  it('选区起点在代码块里、终点在段落,拖到代码块内选区之前:代码块保留,插入纯文字', async () => {
    const { crepe, view, cm } = await mountCode();
    startRangeDrag(view, range(view, 'code').from + 2, range(view, 'Omega para.').from + 6);
    await dropInCode(cm, 1, false, '```\nde\n```\n\nOmega ');
    expect(crepe.getMarkdown()).toBe('Alpha para.\n\n```\ncde\n\nOmega opara.\n```\n');
  });

  it('选区两端都在代码块外(跨两段),拖进代码块:代码块保留,插入纯文字(段间空行)', async () => {
    const TWO = 'Alpha para.\n\nBeta para.\n\n```\ncode\n```\n';
    render(<MilkdownEditor tabId="/w/t.md" fileName="/w/t.md" defaultValue={TWO} />);
    const { crepe, view } = await mountAt(0, TWO);
    const cm = CmView.findFromDOM(view.dom.querySelector<HTMLElement>('.milkdown-code-block .cm-editor')!)!;
    startRangeDrag(view, range(view, 'para.').from, range(view, 'Beta').to + 1);
    await dropInCode(cm, 3, false, 'para.\n\nBeta ');
    expect(crepe.getMarkdown()).toBe('Alpha para.\n\n```\ncodpara.\n\nBeta e\n```\n');
  });

  it('代码块内部自身拖动:仍按 CodeMirror 规则(落在被拖选区内不执行,选区外移动)', async () => {
    const { crepe, cm } = await mountCode();
    cm.focus();
    cm.dispatch({ selection: { anchor: 0, head: 2 } });
    const start = (): void => {
      const e = new DragEvent('dragstart', { bubbles: true, cancelable: true, clientX: 1, clientY: 1 });
      Object.defineProperty(e, 'dataTransfer', { value: { setData: () => undefined, files: [], types: [] } });
      cm.contentDOM.dispatchEvent(e);
    };
    start();
    await dropInCode(cm, 1, false, 'co');
    expect(cm.state.doc.toString()).toBe('code');
    start();
    await dropInCode(cm, 4, false, 'co');
    expect(cm.state.doc.toString()).toBe('deco');
    expect(crepe.getMarkdown()).toBe('Alpha para.\n\n```\ndeco\n```\n\nOmega para.\n');
  });
});

describe('从编辑器外(代码编辑器 / 其它应用)拖来的纯文字:与粘贴同样按 Markdown 解析', () => {
  const TARGET = 'Target para.\n\n```\ncode\n```\n';

  async function mountTarget(): Promise<{ crepe: CrepeType; view: EditorView }> {
    render(<MilkdownEditor tabId="/w/d.md" fileName="/w/d.md" defaultValue={TARGET} />);
    return mountAt(0, TARGET);
  }

  it('只带 text/plain 的拖入:`**bold**` 成粗体、行中 `#` 是普通字符,插在放下处(保存不转义)', async () => {
    const { crepe, view } = await mountTarget();
    const e = await dropAt(view, range(view, 'Target para.').to, { 'text/plain': '**bold** and # not' });
    expect(e.defaultPrevented).toBe(true);
    expect(crepe.getMarkdown()).toBe('Target para.**bold** and # not\n\n```\ncode\n```\n');
  });

  it('落点在代码块里:按纯文本插入(与代码块里粘贴相同)', async () => {
    const { crepe, view } = await mountTarget();
    await dropAt(view, range(view, 'code').to, { 'text/plain': '**x**' });
    expect(crepe.getMarkdown()).toBe('Target para.\n\n```\ncode**x**\n```\n');
  });

  it('只带 text/uri-list(没有 text/plain)的拖入:按字面插入,不按 Markdown 解析', async () => {
    const { crepe, view } = await mountTarget();
    await dropAt(view, range(view, 'Target para.').to, { 'text/uri-list': '**x**' });
    expect(crepe.getMarkdown()).toBe('Target para.\\*\\*x\\*\\*\n\n```\ncode\n```\n');
  });

  describe('拖进带格式的文字中间:单段纯文字继承落点格式(与粘贴相同),不把原格式切成两段', () => {
    const MARKED = 'A **boldword** z [linktext](http://e.com) q `codeword` end.\n';

    async function mountMarked(): Promise<{ crepe: CrepeType; view: EditorView }> {
      render(<MilkdownEditor tabId="/w/m.md" fileName="/w/m.md" defaultValue={MARKED} />);
      return mountAt(0, MARKED);
    }

    it.each([
      ['粗体', 'bold', 'A **boldXYZword** z [linktext](http://e.com) q `codeword` end.\n'],
      ['链接', 'link', 'A **boldword** z [linkXYZtext](http://e.com) q `codeword` end.\n'],
      ['行内代码', 'code', 'A **boldword** z [linktext](http://e.com) q `codeXYZword` end.\n'],
      ['段尾(无格式)', 'end.', 'A **boldword** z [linktext](http://e.com) q `codeword` end.XYZ\n'],
    ])('%s中间放下 XYZ', async (_name, needle, expected) => {
      const { crepe, view } = await mountMarked();
      await dropAt(view, range(view, needle).to, { 'text/plain': 'XYZ' });
      expect(crepe.getMarkdown()).toBe(expected);
    });

    it('拖入 `**x**`(自带粗体)到粗体中间:仍是粗体,与粘贴相同', async () => {
      const { crepe, view } = await mountMarked();
      await dropAt(view, range(view, 'bold').to, { 'text/plain': '**x**' });
      expect(crepe.getMarkdown()).toBe('A **boldxword** z [linktext](http://e.com) q `codeword` end.\n');
    });
  });

  it('多段纯文字拖进表格单元格:与粘贴相同合并为一行插在格内,表格结构不变', async () => {
    const TABLE = '| cellone | 2 |\n| ------- | - |\n| a       | b |\n';
    render(<MilkdownEditor tabId="/w/t.md" fileName="/w/t.md" defaultValue={TABLE} />);
    const { crepe, view } = await mountAt(0, TABLE);
    await dropAt(view, range(view, 'cell').to, { 'text/plain': 'p1\n\np2' });
    expect(crepe.getMarkdown()).toBe('| cellp1 p2one | 2 |\n| ------------ | - |\n| a            | b |\n');
  });

  describe('拖进表格单元格里带格式的文字中间:单段纯文字同样继承落点格式(与格内粘贴相同)', () => {
    const CELL = 'a **boldword** [linktext](http://e.com)';
    const TABLE = `| ${CELL} | 2 |\n| ${'-'.repeat(CELL.length)} | - |\n| x${' '.repeat(CELL.length - 1)} | y |\n`;

    it.each([
      ['粗体', 'bold', 'XYZ', 'a **boldXYZword** [linktext](http://e.com)'],
      ['链接', 'link', 'XYZ', 'a **boldword** [linkXYZtext](http://e.com)'],
      ['粗体(自带粗体 `**x**`,照解析)', 'bold', '**x**', 'a **boldxword** [linktext](http://e.com)'],
    ])('%s中间放下', async (_name, needle, dropped, cell) => {
      render(<MilkdownEditor tabId="/w/tm.md" fileName="/w/tm.md" defaultValue={TABLE} />);
      const { crepe, view } = await mountAt(0, TABLE);
      await dropAt(view, range(view, needle).to, { 'text/plain': dropped });
      expect(crepe.getMarkdown().split('\n')[0]).toBe(`| ${cell} | 2 |`);
    });
  });

  it('编辑视图内部拖动(带 text/plain 的 Markdown 源码):仍是移动,不按源码重新解析', async () => {
    const { crepe, view } = await mountOne();
    startTextDrag(view, 'bold');
    await dropAt(view, range(view, 'here').to, { 'text/plain': '**bold**', 'text/html': '<strong>bold</strong>' });
    expect(crepe.getMarkdown()).toBe('First para with  word.\n\nSecond para here**bold**.\n\n- item one\n- item two\n');
  });
});

describe('整块拖动(块手柄):仍按块间指示线落到块与块之间', () => {
  it('拖动时显示指示线;放下后整块移到块间,文字中的落点不拆开别的块', async () => {
    const { crepe, view } = await mountOne();
    startBlockDrag(view, 'Second para here.');
    expect(await indicatorShownOnDragover(crepe, view, 13)).toBe(true);
    const e = await dropAt(view, range(view, 'bold').from);
    expect(e.defaultPrevented).toBe(true);
    const md = crepe.getMarkdown();
    expect(md.split('\n\n').filter((b) => b === 'Second para here.')).toHaveLength(1);
    expect(md).toContain('First para with **bold** word.');
    expect(md).toContain('- item one\n- item two\n');
  });

  it('选中文字时用块手柄拖动别的块、落点在选中文字中间:整块照常移动(选区守卫只管拖动选中文字)', async () => {
    const { crepe, view } = await mountOne();
    const { from, to } = range(view, 'bold');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
    startBlockDrag(view, 'Second para here.');
    await indicatorShownOnDragover(crepe, view, 15);
    const e = await dropAt(view, from + 2);
    expect(e.defaultPrevented).toBe(true);
    expect(crepe.getMarkdown()).not.toBe(MD);
    expect(crepe.getMarkdown().split('\n\n').filter((b) => b === 'Second para here.')).toHaveLength(1);
  });

  it('从别的编辑器用块手柄拖来的整块:目标编辑器同样显示指示线', async () => {
    render(
      <>
        <MilkdownEditor tabId="/w/a.md" fileName="/w/a.md" defaultValue={MD} />
        <MilkdownEditor tabId="/w/b.md" fileName="/w/b.md" defaultValue={MD} />
      </>,
    );
    const a = await mountAt(0);
    const b = await mountAt(1);
    startBlockDrag(a.view, 'Second para here.');
    expect(await indicatorShownOnDragover(b.crepe, b.view, 14)).toBe(true);
  });
});
