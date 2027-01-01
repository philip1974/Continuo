// @vitest-environment jsdom
// BDD: search-editor / 未保存搜索编辑器的 tab 标题「Search: 查询」随查询的每次变化更新 —— 不只是第一次(第一次改动顺带
// 让 tab 变脏、tab 项因脏标记翻转重渲);之后继续改查询(tab 已脏,脏标记不再变)标题也要跟上。VSCode SearchEditorInput.getName
// 取当前查询,查询变化即 _onDidChangeLabel 刷新标签。(边界审计第 354 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { EditorHeader } from '../../panels/Editor/EditorHeader';
import { useEditorStore } from '../../stores/editor.store';
import { coApp } from '../../plugins/co-app';
import { EditorActionRegistry } from '../../plugins/registries/EditorActionRegistry';
import { getLocale, notifyLocaleChange, setLocale } from '../../i18n';
import { serializeSearchEditor } from '../../panels/SearchEditor/search-editor-serialization';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';

const SEARCH = 'untitled:Search-1';
const before = getLocale();
beforeEach(() => {
  setLocale('en');
  const initial = serializeSearchEditor({ query: '' }, '');
  useEditorStore.setState({
    tabs: [
      { id: SEARCH, filePath: SEARCH, content: initial, originalContent: initial, dirty: false },
      { id: '/w/a.md', filePath: '/w/a.md', content: '', originalContent: '', dirty: false },
    ],
    activeTabId: SEARCH,
    groups: [{ id: PRIMARY_EDITOR_GROUP_ID, tabIds: [SEARCH, '/w/a.md'], activeTabId: SEARCH }],
    activeGroupId: PRIMARY_EDITOR_GROUP_ID,
    mode: 'source',
  });
  (coApp as { editorActions: EditorActionRegistry }).editorActions = new EditorActionRegistry();
});
afterEach(() => {
  cleanup();
  setLocale(before);
  notifyLocaleChange();
});

const typeQuery = (query: string) =>
  act(() => useEditorStore.getState().updateContent(SEARCH, serializeSearchEditor({ query }, '')));
const searchTabText = () => screen.getAllByRole('tab')[0]!.textContent ?? '';

describe('未保存搜索编辑器的 tab 标题跟随查询', () => {
  it('连续输入查询:每一步 tab 标题都是当前查询', () => {
    render(<EditorHeader onCloseRequest={() => {}} onCloseTabsRequest={() => {}} />);
    expect(searchTabText()).toContain('Search');
    typeQuery('f');
    expect(searchTabText()).toContain('Search: f');
    typeQuery('fo');
    expect(searchTabText()).toContain('Search: fo');
    typeQuery('foo');
    expect(searchTabText()).toContain('Search: foo');
  });
});
