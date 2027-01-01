// BDD: editor-close-while-saving —— 「关闭已保存」把正在保存的 tab 算作已保存(VSCode doGetEditorsToClose savedOnly:!isDirty() || isSaving())
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore, type EditorTab } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { setLocale } from '../../i18n';
import { saveActiveEditor } from '../../panels/Editor/editor-commands';

const mocks = vi.hoisted(() => ({ readFile: vi.fn(), writeFile: vi.fn(), release: null as null | (() => void) }));
vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: { readFile: mocks.readFile, writeFile: mocks.writeFile, onDirChanged: vi.fn(() => vi.fn()) },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({ notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn() } }));

const A = '/w/a.ts';
const B = '/w/b.ts';
const tab = (p: string, dirty: boolean): EditorTab => ({ id: p, filePath: p, content: dirty ? 'mine' : 'orig', originalContent: 'orig', dirty });

beforeEach(() => {
  setLocale('en');
  mocks.readFile.mockResolvedValue({ ok: true, data: 'orig' });
  mocks.writeFile.mockImplementation(() => new Promise((res) => { mocks.release = () => res({ ok: true, data: undefined }); }));
  useEditorStore.setState({ tabs: [tab(A, true), tab(B, false)], activeTabId: A, mode: 'source' });
});
afterEach(() => cleanup());

describe('关闭已保存 × 保存中', () => {
  it('⌘S 写盘未完成时右键「关闭已保存」→ 保存中的与干净的都关(保存照常完成)', async () => {
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    let sp: Promise<void> | undefined;
    act(() => {
      sp = saveActiveEditor();
    });
    await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(mocks.writeFile).toHaveBeenCalledTimes(1);
    const first = Array.from(document.querySelectorAll<HTMLElement>('[role=tab]')).find((el) => el.textContent?.startsWith('a.ts'))!;
    fireEvent.contextMenu(first);
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Close Saved' }));
    });
    await act(() => new Promise((r) => setTimeout(r, 10)));
    mocks.release?.();
    await act(async () => {
      await sp;
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(useEditorStore.getState().tabs).toEqual([]);
  });
});
