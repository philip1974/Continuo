// @vitest-environment jsdom
// BDD: editor-clipboard —— Markdown 编辑 / 预览(真实 Crepe)代码块工具条「复制」走应用剪贴板通道(启动时缓存的剪贴板),
// 不走上游 navigator.clipboard / 主窗口 document.execCommand('copy')(PROD 被 sandboxSweep 清掉、popout 子窗无效);失败给可见提示。
// 见同目录 README「5. Markdown 代码块复制」。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const writeText = vi.hoisted(() => vi.fn<(text: string) => Promise<void>>());
const notifyError = vi.hoisted(() => vi.fn());

vi.mock('@/plugins/sandbox-sweep', () => ({
  getCachedClipboard: () => ({ writeText, readText: async () => '' }),
}));
vi.mock('@/notifications/notify', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/notifications/notify')>();
  return { ...mod, notify: { ...mod.notify, error: notifyError } };
});
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';

const TAB = '/w/code.md';
const DOC = 'intro\n\n```js\nlet a = 1;\nlet b = 2;\n```\n\n```py\nprint(3)\n```\n';

beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  cleanup();
  writeText.mockReset();
  notifyError.mockReset();
});

async function copyButtons(readonly: boolean): Promise<HTMLButtonElement[]> {
  const { container } = render(<MilkdownEditor tabId={TAB} fileName={TAB} readonly={readonly} defaultValue={DOC} />);
  for (let i = 0; i < 200; i++) {
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.milkdown-code-block .copy-button')];
    if (buttons.length === 2 && container.querySelector('.ProseMirror[aria-label]')) return buttons;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error('代码块未渲染');
}

describe('代码块「复制」', () => {
  it.each([
    ['只读预览', true],
    ['编辑模式', false],
  ])('%s:写入该代码块的内容(经缓存的剪贴板)', async (_name, readonly) => {
    writeText.mockResolvedValue(undefined);
    const [, second] = await copyButtons(readonly);
    await act(async () => {
      second!.click();
    });
    expect(writeText).toHaveBeenCalledWith('print(3)');
    expect(notifyError).not.toHaveBeenCalled();
  });

  it('写入失败:可见错误提示(同应用其它复制入口)', async () => {
    writeText.mockRejectedValue(new Error('Document is not focused'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [first] = await copyButtons(true);
    await act(async () => {
      first!.click();
    });
    expect(writeText).toHaveBeenCalledWith('let a = 1;\nlet b = 2;');
    expect(notifyError).toHaveBeenCalledTimes(1);
  });
});
