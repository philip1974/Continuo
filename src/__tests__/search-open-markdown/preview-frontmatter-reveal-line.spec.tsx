// @vitest-environment jsdom
// BDD: search-open-markdown / 带 YAML frontmatter 的 Markdown 在预览模式下按源码行定位(搜索结果、同文档 `#片段`):预览把 frontmatter
// 换成 yaml 代码块(toPreviewMarkdown)时多出一行空行,定位仍须落在源码行对应的块与匹配上,不落到上一块(VSCode 预览按源码 data-line 定位,frontmatter 不改行号)。(边界审计第 253 轮)
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Crepe as CrepeType } from '@milkdown/crepe';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { toPreviewMarkdown } from '../../panels/Editor/milkdown-roundtrip-safety';
import { __resetMarkdownRevealForTest, revealInMarkdown } from '../../panels/Editor/markdown-reveal-registry';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';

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

interface PmView {
  state: {
    doc: { textBetween(from: number, to: number): string; resolve(pos: number): { parent: { textContent: string } } };
    selection: { from: number; to: number };
  };
}

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  cleanup();
  instances.length = 0;
  __resetMarkdownRevealForTest();
});

const TAB = '/r/notes.md';
const DOC = [
  '---', // 1
  'title: x', // 2
  '---', // 3
  '## Alpha', // 4
  '## Beta', // 5
  '', // 6
  'first line', // 7
  'second line', // 8
  '',
].join('\n');

async function mountPreview(): Promise<PmView> {
  const preview = toPreviewMarkdown(DOC);
  render(<MilkdownEditor tabId={TAB} fileName={TAB} defaultValue={preview} value={preview} readonly />);
  for (let i = 0; i < 300; i++) {
    try {
      const view = instances.at(-1)?.editor.ctx.get<PmView, 'editorView'>('editorView');
      if (view?.state && document.querySelector('.ProseMirror[aria-label]')) return view;
    } catch {
      /* 尚未就绪 */
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error('Crepe 未挂载');
}

async function reveal(line: number, column: number, length: number): Promise<string> {
  let outcome = '';
  await act(async () => {
    outcome = await revealInMarkdown(TAB, { line, column, length, focus: false }, PRIMARY_EDITOR_GROUP_ID);
  });
  return outcome;
}

describe('预览模式定位:frontmatter 之后的源码行', () => {
  it('定位到第 5 行的标题「Beta」:选中 Beta,不是上一行的 Alpha', async () => {
    const view = await mountPreview();
    expect(await reveal(5, 4, 4)).toBe('applied');
    const { from, to } = view.state.selection;
    expect(view.state.doc.textBetween(from, to)).toBe('Beta');
  });

  it('定位到第 8 行的匹配「second」:选中第 8 行的文字,不是第 7 行', async () => {
    const view = await mountPreview();
    expect(await reveal(8, 1, 6)).toBe('applied');
    const { from, to } = view.state.selection;
    expect(view.state.doc.textBetween(from, to)).toBe('second');
  });
});
