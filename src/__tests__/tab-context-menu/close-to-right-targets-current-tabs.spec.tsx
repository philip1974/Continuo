// @vitest-environment jsdom
// BDD: tab-context-menu / 菜单开着时 tab 列表变了(agent / 拖入 / 别处又打开了文件),执行「关闭右侧」「关闭其他」作用于执行
// 那一刻本组的 tab,菜单项的可用状态也随之更新 —— 不按菜单打开时的旧列表(否则新打开在右侧的 tab 不被关、「关闭右侧」
// 一直灰着)。VSCode closeEditorsToTheRight / closeOtherEditors 在动作运行时取 group.editors。(边界审计第 354 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { EditorHeader } from '../../panels/Editor/EditorHeader';
import { createTab, useEditorStore, type EditorTab } from '../../stores/editor.store';
import { coApp } from '../../plugins/co-app';
import { EditorActionRegistry } from '../../plugins/registries/EditorActionRegistry';
import { getLocale, notifyLocaleChange, setLocale } from '../../i18n';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';

const items = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'));
const labelOf = (el: HTMLElement): string => el.querySelector('.wm-menu-item__content')?.textContent ?? '';
const item = (label: string): HTMLElement => items().find((el) => labelOf(el) === label)!;
const afterMenuClose = () => act(() => new Promise((r) => setTimeout(r, 0)));
const tabEl = (name: string): HTMLElement =>
  Array.from(document.querySelectorAll<HTMLElement>('[role=tab]')).find((el) => el.textContent?.startsWith(name))!;
const editorTab = (id: string): EditorTab => ({ id, filePath: id, content: '', originalContent: '', dirty: false });

const before = getLocale();
beforeEach(() => {
  setLocale('en');
  useEditorStore.setState({
    tabs: [editorTab('/w/a.ts'), editorTab('/w/b.ts')],
    activeTabId: '/w/b.ts',
    groups: [{ id: PRIMARY_EDITOR_GROUP_ID, tabIds: ['/w/a.ts', '/w/b.ts'], activeTabId: '/w/b.ts' }],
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

describe('菜单开着时 tab 列表变化', () => {
  it('最右 tab 的菜单开着时右侧又打开了 tab →「关闭右侧」变为可用,执行时关掉它', async () => {
    const onCloseTabsRequest = vi.fn();
    render(<EditorHeader onCloseRequest={() => {}} onCloseTabsRequest={onCloseTabsRequest} />);
    fireEvent.contextMenu(tabEl('b.ts'));
    expect(item('Close to the Right').hasAttribute('disabled')).toBe(true);
    act(() => useEditorStore.getState().openTab(createTab('/w/c.ts', ''), { activate: false }));
    expect(item('Close to the Right').hasAttribute('disabled')).toBe(false);
    fireEvent.click(item('Close to the Right'));
    await afterMenuClose();
    expect(onCloseTabsRequest).toHaveBeenCalledWith(['/w/c.ts']);
  });

  it('a.ts 的菜单开着时又打开了 c.ts →「关闭其他」关掉 b.ts 与 c.ts', async () => {
    const onCloseTabsRequest = vi.fn();
    render(<EditorHeader onCloseRequest={() => {}} onCloseTabsRequest={onCloseTabsRequest} />);
    fireEvent.contextMenu(tabEl('a.ts'));
    act(() => useEditorStore.getState().openTab(createTab('/w/c.ts', ''), { activate: false }));
    fireEvent.click(item('Close Others'));
    await afterMenuClose();
    expect(onCloseTabsRequest).toHaveBeenCalledWith(['/w/b.ts', '/w/c.ts']);
  });
});
