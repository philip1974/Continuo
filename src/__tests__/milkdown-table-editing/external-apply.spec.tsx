// @vitest-environment jsdom
// 第九十二轮审计 B 组:表格格里有写不出的改动(格内粘贴「段落 + HTML 块」)时,别处来的内容(还原 / 外部重载 / 另一编辑器组)
// 照样套进 Milkdown 视图 —— 此前套用事务跨表格边界,被「不让事务改坏表格」的兜底(breaksTable)静默拦下,视图停在旧内容,
// 基线却已推进:tab 显示干净而视图与磁盘不一致,之后的输入也写不回。见同目录 README.md。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Crepe as CrepeType } from '@milkdown/crepe';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { paste } from '../editor-milkdown-structure-writeback/harness';

const instances = vi.hoisted(() => [] as CrepeType[]);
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

afterEach(() => {
  cleanup();
  instances.length = 0;
  document.body.innerHTML = '';
});

const DISK = '# T\n\n| colA | colB |\n|---|---|\n| c1 | c2 |\n\nafter\n';

const viewOf = (crepe: CrepeType): EditorView => crepe.editor.ctx.get<EditorView, 'editorView'>('editorView');

async function waitMounted(): Promise<CrepeType> {
  for (let i = 0; i < 100; i++) {
    const crepe = instances.at(-1);
    try {
      if (crepe && viewOf(crepe).state) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0));
        });
        return crepe;
      }
    } catch {
      /* 尚未就绪 */
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error('Crepe 未挂载');
}

function caretAfter(view: EditorView, needle: string): void {
  let pos = -1;
  view.state.doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text!.includes(needle)) pos = p + n.text!.indexOf(needle) + needle.length;
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
}

const ui = (value: string, epoch: number, onChange: (md: string) => void, onUnsavedEdits: (on: boolean) => void) => (
  <MilkdownEditor
    tabId="/t.md"
    defaultValue={DISK}
    value={value}
    reloadEpoch={epoch}
    onChange={onChange}
    onUnsavedEdits={onUnsavedEdits}
  />
);

/** 挂载 → 格内粘贴写不出的内容 → `after` 后打 Z;返回视图与最近上抛的内容。 */
async function setup() {
  const onChange = vi.fn();
  const onUnsavedEdits = vi.fn();
  const r = render(ui(DISK, 0, onChange, onUnsavedEdits));
  const crepe = await waitMounted();
  const view = viewOf(crepe);
  caretAfter(view, 'colB');
  paste(view, { text: 'para P1\n\n<div>P2</div>\n' });
  caretAfter(view, 'after');
  view.dispatch(view.state.tr.insertText('Z'));
  await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 3000 });
  await vi.waitFor(() => expect(onUnsavedEdits).toHaveBeenLastCalledWith(true, 'table'), { timeout: 3000 });
  return { ...r, crepe, view, onChange, onUnsavedEdits, last: () => onChange.mock.calls.at(-1)![0] as string };
}

describe('表格格里有写不出的改动时,外部内容照样套进视图', () => {
  it('还原文件(reloadEpoch 递增):视图换成磁盘内容,不再报告写不出;之后的输入照常上抛', async () => {
    const { rerender, crepe, view, onChange, onUnsavedEdits } = await setup();
    expect(view.state.doc.textContent).toContain('P1');
    await act(async () => {
      rerender(ui(DISK, 1, onChange, onUnsavedEdits));
    });
    expect(view.state.doc.textContent).not.toContain('P1');
    expect(view.state.doc.textContent).not.toContain('afterZ');
    expect(crepe.getMarkdown()).toBe(DISK);
    expect(onUnsavedEdits).toHaveBeenLastCalledWith(false);
    const calls = onChange.mock.calls.length;
    caretAfter(view, 'after');
    view.dispatch(view.state.tr.insertText('Q'));
    await vi.waitFor(() => expect(onChange.mock.calls.length).toBeGreaterThan(calls), { timeout: 3000 });
    expect(onChange.mock.calls.at(-1)![0]).toBe(DISK.replace('after', 'afterQ'));
  });

  it('另一编辑器组改的内容(同 epoch 的 value 变化)同样套进视图', async () => {
    const { rerender, view, onChange, onUnsavedEdits } = await setup();
    const other = DISK.replace('after', 'afterW');
    await act(async () => {
      rerender(ui(other, 0, onChange, onUnsavedEdits));
    });
    expect(view.state.doc.textContent).toContain('afterW');
    expect(view.state.doc.textContent).not.toContain('P1');
  });
});
