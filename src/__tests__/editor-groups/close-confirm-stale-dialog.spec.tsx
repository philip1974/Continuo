// @vitest-environment jsdom
// BDD: editor-groups / 后来的确认已顶替、旧框还没重画时的点击不结算新候选(边界审计第 210 轮)
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: '' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      stat: vi.fn(async () => ({ ok: false, code: 'FS_NOT_FOUND', message: 'x' })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, editorGroupIdsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { closeAllEditors, editorGroupCloseGuard } from '../../panels/Editor/editor-commands';
import { setLocale } from '../../i18n';

const A = '/w/a.ts';
const B = '/w/b.ts';
const st = () => useEditorStore.getState();
const panelApi = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });

/** 每个编辑器组一个面板。 */
function Groups() {
  const ids = useEditorStore((s) => editorGroupIdsOf(s).join('|'));
  return (
    <div>
      {ids.split('|').map((id) => (
        <EditorPanel key={id} api={panelApi(id) as never} />
      ))}
    </div>
  );
}

beforeEach(() => {
  setLocale('en');
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    stickyTabs: new Map(),
    previewTabs: new Map(),
    tabMru: new Map(),
    mode: 'source',
    viewRefs: new Map(),
  });
  // 两个组:editor = [A(脏)],editor:2 = [B(脏)];活动组 editor
  st().openTab(createTab(A, 'a'));
  st().splitGroup('editor', 'editor:2', null);
  st().openTab(createTab(B, 'b'), { groupId: 'editor:2' });
  st().setActiveGroup('editor');
  st().updateContent(A, 'a1');
  st().updateContent(B, 'b1');
});
afterEach(() => cleanup());

describe('关组的确认框(只列 a.ts)开着时发起全部关闭', () => {
  it('新框(a.ts + b.ts)画出之前点了旧框的「不保存」→ 没列在旧框里的 b.ts 不被丢弃', async () => {
    render(<Groups />);
    act(() => {
      void editorGroupCloseGuard('editor');
    });
    const dontSave = await screen.findByRole('button', { name: "Don't Save" });
    expect(screen.getByRole('dialog').textContent).toContain('a.ts');
    expect(screen.getByRole('dialog').textContent).not.toContain('b.ts');
    // 同一轮里:全部关闭换上新的确认(尚未重渲染),紧接着旧框上的点击到达
    let closeAllDone = false;
    act(() => {
      void closeAllEditors(false).then(() => {
        closeAllDone = true;
      });
      fireEvent.click(dontSave);
    });
    // 等到全部关闭落定,或列出 b.ts 的新框画出
    await waitFor(() => expect(closeAllDone || (screen.queryByRole('dialog')?.textContent ?? '').includes('b.ts')).toBe(true));
    expect(st().tabs.find((t) => t.id === B)?.dirty).toBe(true);
  });
});
