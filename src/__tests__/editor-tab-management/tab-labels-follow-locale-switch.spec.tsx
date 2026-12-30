// @vitest-environment jsdom
// BDD: editor-tab-management / 切换界面语言后,已打开的 tab 上的文案(关闭按钮的可访问名称等)随之换成新语言 ——
// 各 tab 是 memo 组件(拖入几百个文件时不整栏重渲),语言须作为它的失效键。(边界审计第 353 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { EditorHeader } from '../../panels/Editor/EditorHeader';
import { useEditorStore } from '../../stores/editor.store';
import { coApp } from '../../plugins/co-app';
import { EditorActionRegistry } from '../../plugins/registries/EditorActionRegistry';
import { getLocale, notifyLocaleChange, setLocale, t } from '../../i18n';

const before = getLocale();
beforeEach(() => {
  setLocale('en');
  useEditorStore.setState({
    tabs: [
      { id: '/a.md', filePath: '/a.md', content: '', originalContent: '', dirty: false },
      { id: '/b.md', filePath: '/b.md', content: '', originalContent: '', dirty: false },
    ],
    activeTabId: '/a.md',
    mode: 'source',
  });
  (coApp as { editorActions: EditorActionRegistry }).editorActions = new EditorActionRegistry();
});
afterEach(() => {
  cleanup();
  setLocale(before);
  notifyLocaleChange();
});

describe('tab 文案随界面语言切换', () => {
  it('en → zh:关闭按钮的可访问名称换成中文', () => {
    const { container } = render(<EditorHeader onCloseRequest={() => {}} />);
    const enLabel = t('shell.tab.close', { title: 'b.md' });
    expect(container.querySelector(`[aria-label="${enLabel}"]`)).not.toBeNull();
    act(() => {
      setLocale('zh');
      notifyLocaleChange();
    });
    const zhLabel = t('shell.tab.close', { title: 'b.md' });
    expect(zhLabel).not.toBe(enLabel);
    expect(container.querySelector(`[aria-label="${zhLabel}"]`)).not.toBeNull();
    expect(container.querySelector(`[aria-label="${enLabel}"]`)).toBeNull();
  });
});
