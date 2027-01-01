// @vitest-environment jsdom
// BDD: os-file-drop —— 拖入多个文件,读盘期间关掉其中已打开的:结束时活动 tab 是仍开着的那个(此前切到已关闭的 id,单组没有活动
// tab,编辑区空白;VSCode 总有一个存在的活动编辑器)。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ release: null as null | (() => void) }));
vi.mock('@/panels/Editor/editor-file-deps', () => ({
  editorFileDeps: {
    fs: {
      readFile: (p: string) =>
        p === '/w/big'
          ? new Promise((r) => {
              m.release = () => r({ ok: true, data: 'big' });
            })
          : Promise.resolve({ ok: true, data: p }),
    },
  },
}));

import { groupTabsOf, useEditorStore } from '@/stores/editor.store';
import { openDroppedFiles } from '@/shell/dock/explorer-editor-drop';

const st = () => useEditorStore.getState();

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});

describe('拖入多个文件、读盘期间关掉第一个', () => {
  it('结束时活动 tab 是仍开着的文件', async () => {
    const done = openDroppedFiles(['/w/a', '/w/big'], undefined);
    await vi.waitFor(() => expect(m.release).not.toBeNull());
    st().closeTab('/w/a');
    m.release!();
    await done;
    expect(groupTabsOf(st(), 'editor').map((t) => t.id)).toEqual(['/w/big']);
    expect(st().activeTabId).toBe('/w/big');
  });

  // 多组:文件在别的组还开着时,本组关掉的不复活(此前按整个 store 判,switchTab 多组分支把它在本组重新打开)
  it('多组:目标组里关掉的、别的组还开着 → 不在目标组复活,活动的是仍开着的', async () => {
    useEditorStore.setState({
      tabs: [
        { id: '/w/c', filePath: '/w/c', content: '', originalContent: '', dirty: false },
        { id: '/w/a', filePath: '/w/a', content: '', originalContent: '', dirty: false },
      ],
      groups: [
        { id: 'editor', tabIds: ['/w/c'], activeTabId: '/w/c' },
        { id: 'g2', tabIds: ['/w/a'], activeTabId: '/w/a' },
      ],
      activeGroupId: 'editor',
      activeTabId: '/w/c',
    });
    m.release = null;
    const done = openDroppedFiles(['/w/a', '/w/big'], 'editor');
    await vi.waitFor(() => expect(m.release).not.toBeNull());
    st().closeTab('/w/a', 'editor');
    m.release!();
    await done;
    expect(groupTabsOf(st(), 'editor').map((t) => t.id)).toEqual(['/w/c', '/w/big']);
    expect(st().activeTabId).toBe('/w/big');
  });

  it('switchTab 到已不在的 tab(单组)→ 不切', () => {
    st().openTab({ id: '/w/x', filePath: '/w/x', content: '', originalContent: '', dirty: false });
    st().switchTab('/w/gone');
    expect(st().activeTabId).toBe('/w/x');
  });
});
