// @vitest-environment jsdom
// 第七十三轮审计 A1 兜底:被改动的表格怎么写都会拆断表格行 → 序列化写回该表原文时,不把文档当作已保存 —— 序列化报告 lossy,
// MilkdownEditor 回调 onUnsavedEdits,tab 保持未保存(保存后仍脏)并提示一次;编辑器里的内容不回滚。见同目录 README.md。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import type { Node as PmNode } from '@milkdown/kit/prose/model';
import type { EditorView } from '@milkdown/kit/prose/view';
import { configureMarkdownStyle } from '../../panels/Editor/milkdown-markdown-style';
import { configureMarkdownMath } from '../../panels/Editor/milkdown-math';
import { configureSourceBlocks, type MarkdownSourceBlocks } from '../../panels/Editor/milkdown-source-blocks';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { reportUnsavedEdits } from '../../panels/Editor/editor-file-actions';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { notify } from '../../notifications/notify';
import { t } from '@/i18n';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const instances = vi.hoisted(() => [] as Crepe[]);
vi.mock('@milkdown/crepe', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@milkdown/crepe')>();
  class RecordingCrepe extends mod.Crepe {
    constructor(...args: ConstructorParameters<typeof mod.Crepe>) {
      super(...args);
      instances.push(this);
    }
  }
  return { ...mod, Crepe: RecordingCrepe };
});
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () =>
    ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect;
});

const editors: Crepe[] = [];
afterEach(async () => {
  cleanup();
  for (const crepe of editors.splice(0)) await crepe.destroy();
  instances.length = 0;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const DOC = '# T\n\n| Name | Value |\n| --- | --- |\n| apple | 100 |\n| banana | 200 |\n\ntail\n';

function viewOf(crepe: Crepe): EditorView {
  return crepe.editor.ctx.get<EditorView, 'editorView'>('editorView');
}

function posAfter(view: EditorView, needle: string): number {
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos < 0 && node.isText && node.text!.includes(needle)) pos = p + node.text!.indexOf(needle) + needle.length;
  });
  return pos;
}

/**
 * 写不出的表格改动:另一格打字,并把「apple」格的段落换成代码块(界面里造不出来,用来触发「连结构都保不住」的安全网 ——
 * 格内的围栏代码块写成任何源码都会把表格行拆开)。
 */
function unwritableEdit(view: EditorView): void {
  view.dispatch(view.state.tr.insertText('XYZ', posAfter(view, 'banana')));
  const { doc, schema } = view.state;
  let tablePos = -1;
  doc.forEach((node, offset) => {
    if (tablePos < 0 && node.type.name === 'table') tablePos = offset;
  });
  const table = doc.nodeAt(tablePos)!;
  const code = schema.nodes.code_block!.create(null, schema.text('x\ny'));
  // 整张表换成同一张表(格内容 schema 只允许段落,事务里改格内容会被修正;整块替换不检查表内结构)
  const rows: PmNode[] = [];
  table.forEach((row) => {
    const cells: PmNode[] = [];
    row.forEach((cell) => cells.push(cell.textContent === 'apple' ? cell.type.create(cell.attrs, code) : cell));
    rows.push(row.type.create(row.attrs, cells));
  });
  view.dispatch(view.state.tr.replaceWith(tablePos, tablePos + table.nodeSize, table.type.create(table.attrs, rows)));
}

async function openRaw(markdown: string): Promise<{ crepe: Crepe; blocks: MarkdownSourceBlocks }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.ImageBlock]: false } });
  configureMarkdownStyle(crepe, markdown);
  const blocks = configureSourceBlocks(crepe, markdown);
  configureMarkdownMath(crepe);
  editors.push(crepe);
  await crepe.create();
  return { crepe, blocks };
}

describe('序列化:被改动的表格写回原文时报告 lossy', () => {
  it('写得出 → lossy 为 false;写不出 → 表格写回原文、lossy 为 true;编辑器里的内容不回滚', async () => {
    const { crepe, blocks } = await openRaw(DOC);
    const view = viewOf(crepe);
    view.dispatch(view.state.tr.insertText('!', posAfter(view, 'tail')));
    expect(crepe.getMarkdown()).toBe(DOC.replace('tail', 'tail!'));
    expect(blocks.lossy()).toBe(false);
    unwritableEdit(view);
    expect(crepe.getMarkdown()).toBe(DOC.replace('tail', 'tail!'));
    expect(blocks.lossy()).toBe(true);
    expect(blocks.lossyKind()).toBe('table');
    expect(view.state.doc.textContent).toContain('bananaXYZ');
  });

  it('写不出的改动不在表格里 → lossyKind 为 block(第九十二轮审计 A 组 2)', async () => {
    const { crepe, blocks } = await openRaw(DOC);
    const view = viewOf(crepe);
    const { schema } = view.state;
    const at = posAfter(view, 'tail');
    // 删除线末尾是加粗、紧接字母写不出(`~~d**e**~~f`)
    const strike = schema.marks.strike_through!.create();
    const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
    view.dispatch(view.state.tr.replaceWith(at - 4, at, nodes));
    expect(crepe.getMarkdown()).toBe(DOC);
    expect(blocks.lossyKind()).toBe('block');
    unwritableEdit(view);
    crepe.getMarkdown();
    expect(blocks.lossyKind()).toBe('block'); // 表格与别处都有 → 一般文案
  });
});

describe('MilkdownEditor → onUnsavedEdits', () => {
  it('写不出的改动 → 回调 true(上抛的内容与上次相同也回调);卸载时回调 false', async () => {
    const onUnsavedEdits = vi.fn();
    const { unmount } = render(<MilkdownEditor tabId="/t.md" defaultValue={DOC} onUnsavedEdits={onUnsavedEdits} />);
    let crepe: Crepe | undefined;
    for (let i = 0; i < 100 && !crepe; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
      try {
        if (instances.at(-1) && viewOf(instances.at(-1)!).state) crepe = instances.at(-1);
      } catch {
        /* 未就绪 */
      }
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    unwritableEdit(viewOf(crepe!));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(onUnsavedEdits.mock.calls).toEqual([[true, 'table']]);
    unmount();
    expect(onUnsavedEdits.mock.calls).toEqual([[true, 'table'], [false]]);
  });
});

// 还原(reloadEpoch 变)时内容恰与上次上抛的相同(写不出的改动本就没写出去 / 文件已删按当前内容还原):此前视图不换回,写不出的
// 改动留在视图里,之后同类改动也不再回调
describe('写不出的改动遇到内容相同的还原', () => {
  it('还原 → 视图换回这份内容并回调 false', async () => {
    const onUnsavedEdits = vi.fn();
    const ui = (epoch: number) => (
      <MilkdownEditor tabId="/t.md" defaultValue={DOC} value={DOC} reloadEpoch={epoch} onUnsavedEdits={onUnsavedEdits} />
    );
    const { rerender } = render(ui(0));
    let crepe: Crepe | undefined;
    for (let i = 0; i < 100 && !crepe; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
      try {
        if (instances.at(-1) && viewOf(instances.at(-1)!).state) crepe = instances.at(-1);
      } catch {
        /* 未就绪 */
      }
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    unwritableEdit(viewOf(crepe!));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(onUnsavedEdits.mock.calls).toEqual([[true, 'table']]);
    rerender(ui(1));
    expect(viewOf(crepe!).state.doc.textContent).not.toContain('bananaXYZ');
    expect(onUnsavedEdits.mock.calls.at(-1)).toEqual([false]);
  });
});

describe('tab 的未保存状态(editor store)与提示', () => {
  const PATH = '/w/t.md';

  it('setUnsavedEdits:内容与磁盘相同也算脏;保存后仍脏;清除后按内容判断;外部重载 / 还原丢弃', () => {
    useEditorStore.setState({ tabs: [createTab(PATH, DOC)], activeTabId: PATH });
    const tab = () => useEditorStore.getState().tabs[0]!;
    const s = useEditorStore.getState();
    s.setUnsavedEdits(PATH, true);
    expect(tab().dirty).toBe(true);
    s.updateContent(PATH, DOC + 'x');
    s.updateContent(PATH, DOC);
    expect(tab().dirty).toBe(true);
    s.markSaved(PATH, DOC);
    expect(tab().dirty).toBe(true);
    s.setUnsavedEdits(PATH, false);
    expect(tab().dirty).toBe(false);
    s.setUnsavedEdits(PATH, true);
    s.reloadFromDisk(PATH, 'disk\n', undefined, { discardChanges: true });
    expect(tab()).toMatchObject({ dirty: false, content: 'disk\n' });
    expect(tab().unsavedEdits).toBeUndefined();
  });

  it('reportUnsavedEdits:置位并提示一次(三语文案);清除不提示', () => {
    useEditorStore.setState({ tabs: [createTab(PATH, DOC)], activeTabId: PATH });
    const warn = vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
    reportUnsavedEdits(PATH, true, 'table');
    expect(useEditorStore.getState().tabs[0]!.dirty).toBe(true);
    reportUnsavedEdits(PATH, false);
    expect(useEditorStore.getState().tabs[0]!.dirty).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe(t('panels.editor.md.table.unsavedEdits'));
    for (const cat of [en, zh, ko] as Array<Record<string, string>>) expect(cat['panels.editor.md.table.unsavedEdits']).toBeTruthy();
    expect(zh['panels.editor.md.table.unsavedEdits' as keyof typeof zh]).toContain('表格中的部分改动无法保存为 Markdown');
  });

  it('改动不在表格里:提示不提表格(第九十二轮审计 A 组 2,三语)', () => {
    useEditorStore.setState({ tabs: [createTab(PATH, DOC)], activeTabId: PATH });
    const warn = vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
    reportUnsavedEdits(PATH, true, 'block');
    expect(useEditorStore.getState().tabs[0]!.dirty).toBe(true);
    expect(warn.mock.calls[0]![0]).toBe(t('panels.editor.md.unsavedEdits'));
    const key = 'panels.editor.md.unsavedEdits';
    expect(en[key as keyof typeof en]).toBe('Some changes can’t be saved as Markdown. They stay in the editor; the file is kept as unsaved.');
    expect(zh[key as keyof typeof zh]).toBe('部分改动无法保存为 Markdown。改动仍保留在编辑器里，文件保持未保存。');
    expect(ko[key as keyof typeof ko]).toContain('일부 변경 사항을 Markdown으로 저장할 수 없습니다');
    for (const cat of [en, zh, ko] as Array<Record<string, string>>) expect(cat[key]).not.toMatch(/table|表格|표/i);
  });
});
