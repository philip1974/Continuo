// @vitest-environment jsdom
// 真实 Crepe 跑打过构建期补丁的 @milkdown 产物(milkdown-patched project,见 vitest.workspace.ts),经 MilkdownEditor 挂载:
//  - 点击另一个单元格 → 光标放在点击处(上游选中整格的节点选区,接着打字替换整格;第七十二轮审计 B2);
//  - 表格句柄 / 按钮的可访问名称与键盘 / 读屏激活(B6);
//  - 任务勾选框 role="checkbox" / aria-checked / 名称,键盘 / 读屏激活切换,只读不改(B7)。
// 补丁见 scripts/vite-milkdown-link-href.ts。见同目录 README.md 与 src/__tests__/milkdown-list-keys/README.md。
import React from 'react';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import { CellSelection } from '@milkdown/kit/prose/tables';
import type { EditorView } from '@milkdown/kit/prose/view';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { t } from '@/i18n';
import { patchListItemBlock, patchTableBlock } from '../../../scripts/vite-milkdown-link-href';
import DOMPurify from 'dompurify';

const ROOT = path.resolve(__dirname, '../../..');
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
  const rect = (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = rect;
});

afterEach(() => {
  cleanup();
  instances.length = 0;
  document.body.innerHTML = '';
});

async function flush(ms = 20): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mount(markdown: string, readonly = false): Promise<EditorView> {
  render(<MilkdownEditor tabId="/t.md" defaultValue={markdown} readonly={readonly} />);
  for (let i = 0; i < 100; i++) {
    const crepe = instances.at(-1);
    try {
      const view = crepe?.editor.ctx.get<EditorView, 'editorView'>('editorView');
      if (view?.state) {
        await flush();
        return view;
      }
    } catch {
      /* 尚未就绪 */
    }
    await flush();
  }
  throw new Error('Crepe 未挂载');
}

function posAfter(view: EditorView, needle: string): number {
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos < 0 && node.isText && node.text!.includes(needle)) pos = p + node.text!.indexOf(needle) + needle.length;
  });
  if (pos < 0) throw new Error(`找不到 ${needle}`);
  return pos;
}

function markdownOf(): string {
  return instances.at(-1)!.getMarkdown();
}

const TABLE = '| Name | Value |\n| --- | --- |\n| hello world | 1 |\n| banana | 2 |\n';

describe('点击另一个单元格:光标放在点击处(B2)', () => {
  it('从一格点进另一格的文字中间 → 空光标在点击处,接着打字插入而不是替换整格', async () => {
    const view = await mount(TABLE);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, posAfter(view, 'banana'))));
    const target = posAfter(view, 'hello ');
    view.posAtCoords = () => ({ pos: target, inside: target - 1, affinity: 0 });
    const td = [...view.dom.querySelectorAll('td')].find((c) => c.textContent === 'hello world')!;
    td.querySelector('p')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    await flush(40);
    expect(view.state.selection).toBeInstanceOf(TextSelection);
    expect(view.state.selection.empty).toBe(true);
    expect(view.state.selection.from).toBe(target);
    view.dispatch(view.state.tr.insertText('X'));
    expect(markdownOf()).toContain('| hello Xworld | 1 |');
  });
});

describe('表格句柄 / 按钮:可访问名称与键盘激活(B6)', () => {
  it('按钮与句柄有 aria-label(界面语言)', async () => {
    const view = await mount(TABLE);
    const labels = [...view.dom.querySelectorAll('.milkdown-table-block button')].map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(
      (['alignColLeft', 'alignColCenter', 'alignColRight', 'deleteCol', 'deleteRow', 'addRow', 'addCol'] as const).map((k) =>
        t(`panels.editor.md.table.${k}`),
      ),
    );
    expect(labels.every((l) => l && l.length > 0)).toBe(true);
    const handles = [...view.dom.querySelectorAll('.milkdown-table-block .cell-handle')];
    expect(handles.map((h) => [h.getAttribute('role'), h.getAttribute('aria-label')])).toEqual([
      ['button', t('panels.editor.md.table.colHandle')],
      ['button', t('panels.editor.md.table.rowHandle')],
    ]);
  });

  it('键盘 / 读屏激活(click 且 detail = 0)执行按钮动作;鼠标点击(pointerdown 已执行)不重复执行', async () => {
    const view = await mount('| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n| 5 | 6 |\n');
    const rowOf = (needle: string) => view.state.doc.resolve(posAfter(view, needle)).before(-1);
    view.dispatch(view.state.tr.setSelection(CellSelection.rowSelection(view.state.doc.resolve(rowOf('1')))));
    const del = view.dom.querySelector<HTMLButtonElement>('[data-role="row-drag-handle"] button')!;
    del.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    expect(markdownOf()).not.toContain('| 1 | 2 |');
    view.dispatch(view.state.tr.setSelection(CellSelection.rowSelection(view.state.doc.resolve(rowOf('3')))));
    del.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(markdownOf()).toContain('| 3 | 4 |');
    // 对齐按钮
    view.dispatch(view.state.tr.setSelection(CellSelection.colSelection(view.state.doc.resolve(rowOf('b')))));
    const center = view.dom.querySelector<HTMLButtonElement>(`[aria-label="${t('panels.editor.md.table.alignColCenter')}"]`)!;
    center.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    expect(markdownOf().split('\n')[1]!.replace(/ /g, '')).toMatch(/^\|-+\|:-+:\|$/);
    await flush(40); // 上游按钮动作在下一帧把焦点还给编辑区:等它跑完再卸载
  });
});

describe('任务勾选框:读屏与键盘可用(B7)', () => {
  it('role="checkbox" + aria-checked + 名称;普通列表项没有', async () => {
    const view = await mount('- [ ] task a\n- [x] task b\n\n* plain\n');
    const boxes = [...view.dom.querySelectorAll('.label-wrapper')];
    expect(boxes.map((b) => [b.getAttribute('role'), b.getAttribute('aria-checked'), b.getAttribute('aria-label')])).toEqual([
      ['checkbox', 'false', t('panels.editor.md.task.done')],
      ['checkbox', 'true', t('panels.editor.md.task.done')],
      [null, null, null],
    ]);
  });

  it('键盘 / 读屏激活切换勾选,aria-checked 跟着变;只读预览不改文件', async () => {
    const view = await mount('- [ ] task a\n');
    const box = view.dom.querySelector<HTMLElement>('.label-wrapper')!;
    box.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    await flush();
    expect(markdownOf()).toBe('- [x] task a\n');
    expect(view.dom.querySelector('.label-wrapper')!.getAttribute('aria-checked')).toBe('true');
    cleanup();
    instances.length = 0;
    const ro = await mount('- [ ] task a\n', true);
    const roBox = ro.dom.querySelector<HTMLElement>('.label-wrapper')!;
    expect(roBox.getAttribute('aria-disabled')).toBe('true');
    roBox.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    roBox.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    expect(markdownOf()).toBe('- [ ] task a\n');
    expect(ro.state.selection).not.toBeInstanceOf(NodeSelection);
  });
});

describe('列表项图标:清洗结果按图标缓存(长文档首次挂载不逐项清洗)', () => {
  it('60 个列表项挂载的图标清洗次数与 1 个列表项相同(不随列表项数增长),图标照常渲染', async () => {
    const doc = (n: number) => Array.from({ length: n }, (_, i) => `- item ${i}`).join('\n') + '\n\n- [ ] task a\n- [x] task b\n';
    const svgSanitizeCalls = async (n: number): Promise<number> => {
      cleanup();
      instances.length = 0;
      const spy = vi.spyOn(DOMPurify, 'sanitize');
      try {
        const view = await mount(doc(n));
        expect(view.dom.querySelectorAll('.milkdown-list-item-block').length).toBe(n + 2);
        expect(view.dom.querySelectorAll('.milkdown-list-item-block .milkdown-icon svg').length).toBeGreaterThanOrEqual(n + 2);
        return spy.mock.calls.filter(([html]) => typeof html === 'string' && html.includes('<svg')).length;
      } finally {
        spy.mockRestore();
      }
    };
    await svgSanitizeCalls(1); // 预热:模块级缓存装入每种图标
    expect(await svgSanitizeCalls(60)).toBe(await svgSanitizeCalls(1));
  });
});

describe('补丁本身', () => {
  const crepeDir = realpathSync(path.join(ROOT, 'node_modules/@milkdown/crepe'));
  const sibling = (dir: string, name: string): string => realpathSync(path.join(realpathSync(dir), '..', name));
  const components = sibling(sibling(crepeDir, 'kit'), 'components');

  it('table-block:上游点击另一格设节点选区;补丁后设到点击处的文字选区', () => {
    const code = readFileSync(path.join(components, 'lib/table-block/index.js'), 'utf-8');
    expect(code).toContain('NodeSelection.create(state.doc, from + 1)');
    const patched = patchTableBlock(code);
    expect(patched).not.toContain('NodeSelection.create(state.doc, from + 1)');
    expect(patched).toContain('TextSelection.create(state.doc, Math.min(Math.max(pos.pos, from + 2)');
    expect(patched.match(/continuoButtonLabel/g)).toHaveLength(2 * 7 + 2);
  });

  it('list-item-block:补丁后勾选框带 checkbox 语义', () => {
    const code = readFileSync(path.join(components, 'lib/list-item-block/index.js'), 'utf-8');
    expect(code).not.toContain('role: "checkbox"');
    expect(patchListItemBlock(code)).toContain('role: "checkbox"');
  });

  it('锚点对不上(上游改了实现)时直接报错', () => {
    expect(() => patchTableBlock('var unrelated=1;')).toThrow(/table-block/);
    expect(() => patchListItemBlock('var unrelated=1;')).toThrow(/list-item-block/);
  });

  it('renderer 构建、dev 预打包与 vitest 都经过这两个补丁', () => {
    const src = readFileSync(path.join(ROOT, 'scripts/vite-milkdown-link-href.ts'), 'utf-8');
    expect(src).toMatch(/TABLE_BLOCK_BUNDLE\.test\(id\)\) return patchTableBlock\(code\)/);
    expect(src).toMatch(/LIST_ITEM_BUNDLE\.test\(id\)\) return patchListItemBlock\(code\)/);
    expect(src).toMatch(/PATCHED_BUNDLE = new RegExp\([^)]*TABLE_BLOCK_BUNDLE\.source[^)]*LIST_ITEM_BUNDLE\.source/);
    const workspace = readFileSync(path.join(ROOT, 'vitest.workspace.ts'), 'utf-8');
    expect(workspace).toMatch(/MILKDOWN_PATCHED_INCLUDE = \[[^\]]*milkdown-table-editing\/table-block-patches/);
  });
});
