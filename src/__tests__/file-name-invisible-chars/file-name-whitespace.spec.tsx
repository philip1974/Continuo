// @vitest-environment jsdom
// BDD: file-name-invisible-chars / 文件名开头 / 结尾 / 连续空格照原样显示(VSCode iconlabel.css `.label-name` /
// `.label-description` white-space: pre):` lead.txt`、`a  b.txt` 不再被折成 `lead.txt`、`a b.txt`;省略号截断照旧。
// 资源管理器行 / Quick Open / 搜索结果文件行的实际渲染宽度见 e2e tests/e2e/file-name-whitespace.spec.ts。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

vi.mock('@/lib/co-api', () => ({
  coApi: {
    git: { status: vi.fn(async () => ({ ok: false, code: 'GIT_NOT_REPO', message: '' })) },
    fs: { onDirChanged: () => () => {} },
  },
}));

import { FILE_NAME_TEXT_CLASS } from '../../lib/untrusted-text';
import { EditorHeader } from '../../panels/Editor/EditorHeader';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { coApp } from '../../plugins/co-app';
import { EditorActionRegistry } from '../../plugins/registries/EditorActionRegistry';

beforeEach(() => {
  (coApp as { editorActions: EditorActionRegistry }).editorActions = new EditorActionRegistry();
  useWorkspaceStore.setState({ root: '/w' });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    tabMru: new Map(),
    previewTabs: new Map(),
    mode: 'source',
  });
});
afterEach(() => {
  cleanup();
  useWorkspaceStore.setState({ root: null });
});

describe('文件名空格照原样显示', () => {
  it('共用截断类:white-space: pre + 省略号(不用 truncate 的 nowrap)', () => {
    const classes = FILE_NAME_TEXT_CLASS.split(' ');
    expect(classes).toEqual(expect.arrayContaining(['overflow-hidden', 'text-ellipsis', 'whitespace-pre']));
    expect(classes).not.toContain('truncate');
  });

  it('编辑器 tab:标题与区分同名文件的描述都 white-space: pre', async () => {
    const st = useEditorStore.getState();
    for (const p of ['/w/a  b/ lead.txt', '/w/c/ lead.txt']) st.openTab(createTab(p, ''));
    render(<EditorHeader onCloseRequest={vi.fn()} />);
    await act(async () => {
      await Promise.resolve();
    });
    const tabs = screen.getAllByRole('tab');
    const titleSpan = [...tabs[0]!.querySelectorAll('span')].find((el) => el.textContent === ' lead.txt');
    expect(titleSpan?.className.split(' ')).toContain('whitespace-pre');
    const description = tabs[0]!.querySelector('[data-testid="tab-description"]')!;
    expect(description.textContent).toBe('a  b');
    expect(description.className.split(' ')).toContain('whitespace-pre');
  });
});
