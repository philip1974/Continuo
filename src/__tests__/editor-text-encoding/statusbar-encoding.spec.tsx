// @vitest-environment jsdom
// 状态栏编码 / 行尾项:显示活动文本 tab 的编码与行尾,点击打开更改文件编码 / 更改行尾序列;图片 tab 不显示。行为见同目录 README。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { StatusBar } from '../../shell/StatusBar';
import { useEditorStore, type EditorTab } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useEncodingPickerStore } from '../../plugins/editor-encoding/store';
import { changeLineEnding, openChangeEncoding, openChangeEol } from '../../plugins/editor-encoding/encoding-actions';
import { defaultSearchConfig, serializeSearchEditor } from '../../panels/SearchEditor/search-editor-serialization';
import { computeTextStats } from '../../lib/text-stats';
import { setLocale } from '../../i18n';

function renderTab(tab: Partial<EditorTab> & { filePath: string; content: string }) {
  useEditorStore.setState({
    tabs: [{ id: tab.filePath, originalContent: tab.content, dirty: false, ...tab }],
    activeTabId: tab.filePath,
  });
  return render(<StatusBar />).container;
}

beforeEach(() => {
  _resetLmApiForTest();
  Object.defineProperty(window, 'api', { value: {}, writable: true, configurable: true });
  captureLmApi();
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEncodingPickerStore.getState().close();
  setLocale('en');
});
afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
});

describe('状态栏编码 / 行尾', () => {
  it('显示编码短名与行尾;缺省 UTF-8 / LF', () => {
    let c = renderTab({ filePath: '/w/a.txt', content: 'a\nb' });
    expect(c.querySelector('[data-statusbar-encoding]')?.textContent).toBe('UTF-8');
    expect(c.querySelector('[data-statusbar-eol]')?.textContent).toBe('LF');
    cleanup();
    c = renderTab({ filePath: '/w/b.txt', content: 'a\r\nb\r\n', encoding: 'utf16le' });
    expect(c.querySelector('[data-statusbar-encoding]')?.textContent).toBe('UTF-16 LE');
    expect(c.querySelector('[data-statusbar-eol]')?.textContent).toBe('CRLF');
    cleanup();
    c = renderTab({ filePath: '/w/c.txt', content: '', encoding: 'utf8bom' });
    expect(c.querySelector('[data-statusbar-encoding]')?.textContent).toBe('UTF-8 with BOM');
    cleanup();
    c = renderTab({ filePath: '/w/d.txt', content: '中', encoding: 'gbk', encodingPinned: true });
    expect(c.querySelector('[data-statusbar-encoding]')?.textContent).toBe('GBK');
  });

  // 第二百九十轮 B 组:行尾是文档属性(VSCode 模型 EOL),内容没有换行时显示文档记住的行尾,不按内容判成 LF
  it('内容没有换行:显示文档记住的行尾(EditorTab.eol),缺省 LF', () => {
    let c = renderTab({ filePath: '/w/a.txt', content: 'x', eol: 'CRLF' });
    expect(c.querySelector('[data-statusbar-eol]')?.textContent).toBe('CRLF');
    cleanup();
    c = renderTab({ filePath: '/w/b.txt', content: '' });
    expect(c.querySelector('[data-statusbar-eol]')?.textContent).toBe('LF');
    cleanup();
    // 有换行按内容
    c = renderTab({ filePath: '/w/c.txt', content: 'a\nb', eol: 'CRLF' });
    expect(c.querySelector('[data-statusbar-eol]')?.textContent).toBe('LF');
  });

  it('点击编码 → 更改文件编码(第一步);点击行尾 → 更改行尾序列', () => {
    const c = renderTab({ filePath: '/w/a.txt', content: 'a\r\n' });
    const enc = c.querySelector<HTMLButtonElement>('[data-statusbar-encoding]')!;
    expect(enc.title).toBe('Select Encoding');
    act(() => fireEvent.click(enc));
    expect(useEncodingPickerStore.getState()).toMatchObject({ isOpen: true, request: { kind: 'action', tabId: '/w/a.txt' } });
    act(() => useEncodingPickerStore.getState().close());
    act(() => fireEvent.click(c.querySelector('[data-statusbar-eol]')!));
    expect(useEncodingPickerStore.getState()).toMatchObject({
      isOpen: true,
      request: { kind: 'eol', tabId: '/w/a.txt' },
      selectedIndex: 1,
    });
  });

  // 第二百六十轮 B 组:Markdown 预览模式下状态栏改 LF / CRLF 直接改写了文档(变脏、无法撤销)。VSCode 行尾项只对文本编辑器显示,
  // Markdown 预览不是文本编辑器;编辑模式(Milkdown,可写)照常
  it('Markdown 预览模式:不显示行尾项,更改行尾序列不执行、文档不变;编辑模式照常显示', () => {
    try {
      useEditorStore.setState({ mode: 'preview' });
      const c = renderTab({ filePath: '/w/n.md', content: '# a\r\nb\r\n' });
      expect(c.querySelector('[data-statusbar-encoding]')?.textContent).toBe('UTF-8');
      expect(c.querySelector('[data-statusbar-eol]')).toBeNull();
      openChangeEol('/w/n.md');
      expect(useEncodingPickerStore.getState().isOpen).toBe(false);
      changeLineEnding('/w/n.md', 'LF');
      expect(useEditorStore.getState().tabs[0]).toMatchObject({ content: '# a\r\nb\r\n', dirty: false });
      act(() => useEditorStore.setState({ mode: 'edit' }));
      expect(c.querySelector('[data-statusbar-eol]')?.textContent).toBe('CRLF');
    } finally {
      useEditorStore.setState({ mode: 'source' });
    }
  });

  it('图片 tab 不显示编码 / 行尾', () => {
    const c = renderTab({ filePath: '/w/p.png', content: '1:2:3' });
    expect(c.querySelector('[data-statusbar-encoding]')).toBeNull();
    expect(c.querySelector('[data-statusbar-eol]')).toBeNull();
  });

  // 第二百六十一轮 B 组:搜索编辑器活动时统计 / 编码 / 行尾按存盘全文(含 `# Query` 头部)算,行尾还能改成 CRLF 使 tab 变脏、存盘却
  // 固定 `\n`。VSCode 状态栏取结果代码编辑器;SearchEditorInput 不支持编码;结果区只读 → 无行尾项、更改行尾 / 编码不执行
  it('搜索编辑器:统计按结果区文本,不显示编码 / 行尾项,更改行尾 / 编码不执行', () => {
    const results = '1 result - 1 file\n\na.ts:\n  1: hello';
    for (const path of ['untitled:Search-1', '/w/s.code-search']) {
      const content = serializeSearchEditor({ ...defaultSearchConfig(), query: 'hello' }, results);
      const c = renderTab({ filePath: path, content });
      const s = computeTextStats(results);
      expect(c.textContent).toContain(`${String(s.lines)} lines · ${String(s.words)} words · ${String(s.chars)} chars`);
      expect(c.querySelector('[data-statusbar-encoding]')).toBeNull();
      expect(c.querySelector('[data-statusbar-eol]')).toBeNull();
      openChangeEol(path);
      openChangeEncoding(path);
      expect(useEncodingPickerStore.getState().isOpen).toBe(false);
      changeLineEnding(path, 'CRLF');
      expect(useEditorStore.getState().tabs[0]).toMatchObject({ content, dirty: false });
      cleanup();
    }
  });
});
