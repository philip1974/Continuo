// @vitest-environment jsdom
// 第 233 轮 B 组:Markdown 编辑模式(真实 Crepe)任务项里的链接上 Ctrl/Cmd+Enter 由编辑器键位切换勾选(改了文档)→ 外层不再同时
// 打开链接;普通段落里的链接 Ctrl/Cmd+Enter 照常打开。可编辑 ProseMirror 对任何 Enter 都 preventDefault,不能据此判断。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';

const DOC = '- [ ] see [tasklink](./a.md) now\n\nplain [paralink](./b.md) end\n';

beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

async function mount(): Promise<{ pm: HTMLElement; onLinkClick: ReturnType<typeof vi.fn> }> {
  const onLinkClick = vi.fn();
  const { container } = render(<MilkdownEditor tabId="/w/t.md" fileName="/w/t.md" defaultValue={DOC} onLinkClick={onLinkClick} />);
  for (let i = 0; i < 200; i++) {
    const pm = container.querySelector<HTMLElement>('.ProseMirror[aria-label]');
    if (pm?.querySelector('a') && pm.getAttribute('contenteditable') === 'true') return { pm, onLinkClick };
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error('编辑器未渲染');
}

/** 光标放进链接文字(DOM 选区 + selectionchange,ProseMirror 据此读回选区)。 */
async function caretIn(pm: HTMLElement, text: string): Promise<void> {
  const a = [...pm.querySelectorAll('a')].find((el) => el.textContent === text)!;
  pm.focus();
  const sel = pm.ownerDocument.getSelection()!;
  sel.collapse(a.firstChild!, 2);
  await act(async () => {
    pm.ownerDocument.dispatchEvent(new Event('selectionchange'));
    await new Promise((r) => setTimeout(r, 50));
  });
}

function modEnter(pm: HTMLElement): void {
  const init = { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true };
  // ProseMirror 的 Mod 按平台取 ⌘ / Ctrl(jsdom 非 mac → Ctrl);外层「打开链接」对两者都认
  const mac = /Mac|iP(hone|[oa]d)/.test(navigator.platform);
  pm.dispatchEvent(new KeyboardEvent('keydown', { ...init, metaKey: mac, ctrlKey: !mac }));
}

describe('Markdown 编辑模式:任务项链接里 ⌘Enter', () => {
  it('任务项里的链接:只切换勾选,不打开链接', async () => {
    const { pm, onLinkClick } = await mount();
    const checked = () => pm.querySelector('li .label')!.classList.contains('checked');
    expect(checked()).toBe(false);
    await caretIn(pm, 'tasklink');
    await act(async () => {
      modEnter(pm);
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(checked()).toBe(true);
    expect(onLinkClick).not.toHaveBeenCalled();
  });

  it('段落里的链接:打开链接', async () => {
    const { pm, onLinkClick } = await mount();
    await caretIn(pm, 'paralink');
    await act(async () => modEnter(pm));
    expect(onLinkClick).toHaveBeenCalledWith('./b.md');
  });
});
